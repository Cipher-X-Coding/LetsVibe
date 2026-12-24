import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { dayNumber, isoDay } from './jalali.js';
import type { OrderSource } from './channels.js';
import { gatewayFees, gatewayGroups, matching, normalize } from './breakdown.service.js';
import type { Range } from './periods.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';

/** What was sold of one thing, what of it has a known cost, and that cost. Money is in the scope's smallest unit. */
interface Sum {
  quantity: number; sales: number;
  /** The part of the sales whose cost is known, the only part profit can be told of. */
  costedSales: number; cost: number;
  unknownQuantity: number; estimatedSales: number; zeroQuantity: number;
  /** The gateway fee that falls on the costed sales. */
  fee: number;
}
const empty = (): Sum => ({ quantity: 0, sales: 0, costedSales: 0, cost: 0, unknownQuantity: 0, estimatedSales: 0, zeroQuantity: 0, fee: 0 });
const FIELDS = Object.keys(empty()) as (keyof Sum)[];
const addTo = (into: Sum, from: Sum) => { for (const f of FIELDS) into[f] += from[f]; };

interface Day { profit: number; costedSales: number; cost: number }
interface Item extends Sum { name: string }
interface Product extends Item { key: string; variations: Map<string, Item> }
interface Totals { total: Sum; bare: number }
/** One gateway: its figures, every fee it took, and the percent (null when stores differ). */
interface Gateway extends Totals { name: string; feeAll: number; percent: number | null }

const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

/**
 * Gross profit of the goods sold in a range: what the lines brought in (after discounts, without tax,
 * shipping or fees) less what they cost. What came back is taken off the line it was sold on, whenever it
 * came back. A line without a known cost is left out of profit and counted apart, never taken as free.
 * Gateway fees are a percent of what each order was paid (less refunds), spread over its lines, so profit
 * is after the fee. Each order belongs to the owner's group of the gateway it was paid through, as in the other reports.
 */
@Injectable()
export class ProfitService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(ReportService) private readonly reports: ReportService) {}

  async profit(list: ReportStore[], query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR', group?: string) {
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const several = list.length > 1;
    const money = (v: number) => Math.round((v / scope.factor) * 100) / 100;

    // Gateway groups of the same name are one group across stores; '' is every gateway in none.
    const names = new Map(list.flatMap((s) => s.paymentGroups ?? []).map((g) => [matching(g.name), g.name]));
    const chosen = group !== undefined && (names.has(group) || (names.size > 0 && group === '')) ? group : null;

    const collect = async (pick: 'range' | 'earlier') => {
      const total = empty();
      const products = new Map<string, Product>();
      let bare = 0;
      let feeAll = 0;
      const gateways = new Map<string, Gateway>();
      /** Of every group, whichever one is picked. */
      const groups = new Map<string, Totals>();
      const days = new Map<string, Day>();
      /** By the way the buyer came, as it is written. */
      const sources = new Map<string, Sum>();
      const onDay = (day: string) => days.get(day) ?? days.set(day, { profit: 0, costedSales: 0, cost: 0 }).get(day)!;
      const inGroup = (key: string) => groups.get(key) ?? groups.set(key, { total: empty(), bare: 0 }).get(key)!;
      for (const s of scope.stores) {
        const { sold, rial } = this.reports.counted(s.store, s.tz, s[pick], scope.currency);
        const groupOf = gatewayGroups(s.store);
        const feeOf = gatewayFees(s.store);
        const gatewayOf = (method: string, on: string) => {
          const name = normalize(method) || 'نامشخص';
          const key = matching(name);
          let found = gateways.get(key);
          if (!found) gateways.set(key, (found = { name, total: empty(), bare: 0, feeAll: 0, percent: feeOf(method, on) }));
          else if (found.percent !== feeOf(method, on)) found.percent = null;
          return found;
        };
        // What the gateway was left holding of each order: everything paid, shipping and tax too, less refunds.
        const held = sql`case when o.status = 'refunded' then 0 else greatest(0, o.total
          - coalesce((select sum(f.total) from refunds f where f.store_id = o.store_id and f.order_id = o.order_id), 0)) end * ${rial}`;
        const day = sql`to_char(coalesce(o.paid_at, o.created_at) at time zone ${s.tz}, 'YYYY-MM-DD')`;
        const [lines, amounts, paid] = await Promise.all([
          // Refunded lines name a product and variation, not an order line, so both sides are summed to that first.
          this.db.execute<Record<string, string>>(sql`
            with lines as (
              select o.order_id, o.status, max(${day}) as day, max(o.payment_method) as method, max(o.source::text) as source, ${rial} as factor, i.product_id, i.variation_id, max(i.name) as name,
                max(coalesce(nullif(i.product_name, ''), i.name)) as product,
                sum(i.quantity) as quantity, sum(i.total * ${rial}) as sales,
                coalesce(sum(i.quantity) filter (where i.unit_cost is not null), 0) as costed_quantity,
                coalesce(sum(i.total * ${rial}) filter (where i.unit_cost is not null), 0) as costed_sales,
                coalesce(sum(i.quantity * i.unit_cost * ${rial}), 0) as cost,
                coalesce(sum(i.total * ${rial}) filter (where i.cost_estimated), 0) as estimated_sales,
                coalesce(sum(i.quantity) filter (where i.unit_cost = 0), 0) as zero_quantity
              from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
              where ${sold} group by o.order_id, o.status, o.currency, i.product_id, i.variation_id, case when i.product_id = 0 then i.name end),
            back as (
              select r.order_id, (e->>'productId')::bigint as product_id, (e->>'variationId')::bigint as variation_id,
                sum((e->>'quantity')::numeric) as quantity, sum((e->>'total')::numeric) as total
              from refunds r cross join lateral jsonb_array_elements(r.items) e where r.store_id = ${s.store.id} group by 1, 2, 3),
            kept as (
              -- The share of each line that stayed sold, by pieces and by money.
              select l.*,
                case when l.status = 'refunded' or l.quantity <= 0 then 0
                  else greatest(0, 1 - coalesce(b.quantity, 0) / l.quantity) end as pieces,
                case when l.status = 'refunded' or l.sales <= 0 then 0
                  else greatest(0, 1 - coalesce(b.total * l.factor, 0) / l.sales) end as money
              from lines l
              left join back b on b.order_id = l.order_id and b.product_id = l.product_id and b.variation_id = l.variation_id),
            held as (
              select o.order_id, ${held} as amount from orders o where ${sold}),
            shared as (
              -- An order's money, spread over its lines by what stayed sold of each.
              select k.*, coalesce(h.amount * k.costed_sales * k.money
                / nullif(sum(k.sales * k.money) over (partition by k.order_id), 0), 0) as costed_held
              from kept k join held h on h.order_id = k.order_id)
            select sum(costed_held) as "costedHeld", day, method, source, product_id as id, variation_id as variation, max(name) as name, max(product) as product,
              sum(quantity * pieces) as quantity, sum(sales * money) as sales,
              sum(costed_sales * money) as "costedSales", sum(cost * pieces) as cost,
              sum((quantity - costed_quantity) * pieces) as "unknownQuantity",
              sum(estimated_sales * money) as "estimatedSales", sum(zero_quantity * pieces) as "zeroQuantity"
            from shared group by day, method, source, product_id, variation_id, case when product_id = 0 then name end
            order by max(order_id)`),
          // Money given back without naming a product comes off the whole profit.
          this.db.execute<{ method: string; day: string; amount: string }>(sql`
            select o.payment_method as method, ${day} as day, coalesce(sum((r.total - r.tax - r.shipping) * ${rial}), 0) as amount
            from orders o join refunds r on r.store_id = o.store_id and r.order_id = o.order_id
            where ${sold} and o.status <> 'refunded' and jsonb_array_length(r.items) = 0
            group by 1, 2`),
          this.db.execute<{ method: string; day: string; amount: string }>(sql`
            select o.payment_method as method, ${day} as day, sum(${held}) as amount from orders o where ${sold} group by 1, 2`),
        ]);
        for (const r of paid.rows) {
          const fee = Number(r.amount) * feeOf(r.method, r.day) / 100;
          const key = matching(groupOf(r.method) ?? '');
          if (chosen !== null && chosen !== key) continue;
          feeAll += fee;
          gatewayOf(r.method, r.day).feeAll += fee;
        }
        for (const r of amounts.rows) {
          const key = matching(groupOf(r.method) ?? '');
          inGroup(key).bare += Number(r.amount);
          if (chosen !== null && chosen !== key) continue;
          bare += Number(r.amount);
          gatewayOf(r.method, r.day).bare += Number(r.amount);
          onDay(r.day).profit -= Number(r.amount);
        }
        const suffix = several ? ` — ${s.store.name}` : '';
        for (const r of lines.rows) {
          const sum = Object.fromEntries(FIELDS.map((f) => [f, Number(r[f])])) as unknown as Sum;
          sum.fee = Number(r.costedHeld) * feeOf(r.method!, r.day) / 100;
          const paid = matching(groupOf(r.method!) ?? '');
          addTo(inGroup(paid).total, sum);
          if (chosen !== null && chosen !== paid) continue;
          addTo(total, sum);
          const from = r.source ?? '';
          addTo(sources.get(from) ?? sources.set(from, empty()).get(from)!, sum);
          const that = onDay(r.day!);
          that.profit += sum.costedSales - sum.cost - sum.fee;
          that.costedSales += sum.costedSales;
          that.cost += sum.cost;
          addTo(gatewayOf(r.method!, r.day!).total, sum);
          const key = `${s.store.id}:${Number(r.id) || r.product}`;
          const product = products.get(key) ?? { ...empty(), key, name: '', variations: new Map<string, Item>() };
          // Later sales come last, so a renamed product ends up with its current name.
          product.name = r.product! + suffix;
          addTo(product, sum);
          products.set(key, product);
          if (Number(r.variation)) {
            const variation = product.variations.get(r.variation!) ?? { ...empty(), name: '' };
            variation.name = r.name!.startsWith(`${r.product} - `) ? r.name!.slice(r.product!.length + 3) : r.name!;
            addTo(variation, sum);
            product.variations.set(r.variation!, variation);
          }
        }
      }
      return { total, products, bare, groups, gateways, feeAll, days, sources };
    };
    const [current, before] = [await collect('range'), await collect('earlier')];

    const figures = (s: Sum, bare = 0) => {
      const profit = s.costedSales - s.cost - s.fee - bare;
      return {
        quantity: Math.round(s.quantity * 100) / 100,
        sales: money(s.sales),
        costedSales: money(s.costedSales),
        cost: money(s.cost),
        fee: money(s.fee),
        profit: money(profit),
        /** Of the sales whose cost is known. */
        margin: percent(profit, s.costedSales),
        unknownQuantity: Math.round(s.unknownQuantity * 100) / 100,
        unknownSales: money(s.sales - s.costedSales),
        estimatedShare: percent(s.estimatedSales, s.costedSales),
        zeroQuantity: Math.round(s.zeroQuantity * 100) / 100,
      };
    };

    const bySource = (found: Map<string, Sum>) => [...found].map(([source, s]) => ({
      source: source ? JSON.parse(source) as OrderSource : null,
      sales: money(s.sales), costedSales: money(s.costedSales), profit: money(s.costedSales - s.cost - s.fee),
    }));

    // Gateways in no group get their own row, only when something was sold through them.
    if (names.size && (current.groups.has('') || chosen === '')) names.set('', 'بدون دسته');
    const nothing: Totals = { total: empty(), bare: 0 };
    const groups = [...names].map(([key, name]) => {
      const now = current.groups.get(key) ?? nothing;
      const earlier = before.groups.get(key) ?? nothing;
      return { key, name, ...figures(now.total, now.bare), previousProfit: figures(earlier.total, earlier.bare).profit };
    });

    const gateways = [...current.gateways].map(([key, g]) => {
      const earlier = before.gateways.get(key) ?? nothing;
      return {
        key, name: g.name, percent: g.percent, feeAll: money(g.feeAll),
        ...figures(g.total, g.bare), previousProfit: figures(earlier.total, earlier.bare).profit,
      };
    }).filter((g) => g.quantity > 0 || g.sales !== 0 || g.feeAll !== 0).sort((a, b) => b.profit - a.profit || b.sales - a.sales);

    const products = [...current.products.values()]
      .filter((p) => p.quantity > 0 || p.sales !== 0)
      .map((p) => {
        const earlier = before.products.get(p.key);
        return {
          key: p.key, name: p.name, ...figures(p),
          previousProfit: money(earlier ? earlier.costedSales - earlier.cost - earlier.fee : 0),
          variations: [...p.variations.values()].map((v) => ({ name: v.name, ...figures(v) })).sort((a, b) => b.profit - a.profit),
        };
      })
      .sort((a, b) => b.profit - a.profit || b.sales - a.sales);

    const { range, earlier } = scope.stores[0]!;
    const describe = (r: Range) => ({ from: isoDay(r.from.day), to: isoDay(r.to.second > 0 ? r.to.day : r.to.day - 1) });
    const period = describe(range);
    /** Every day of the range in order, those with nothing sold too. */
    const first = dayNumber(period.from);
    const series = Array.from({ length: dayNumber(period.to) - first + 1 }, (_, i) => {
      const d = current.days.get(isoDay(first + i));
      return { profit: money(d?.profit ?? 0), costedSales: money(d?.costedSales ?? 0), cost: money(d?.cost ?? 0) };
    });
    return {
      series,
      currency: scope.currency,
      shownCurrency: scope.shown,
      currencies: scope.currencies,
      period,
      comparedPeriod: describe(earlier),
      current: { ...figures(current.total, current.bare), bareRefunds: money(current.bare), feeAll: money(current.feeAll) },
      previous: { ...figures(before.total, before.bare), bareRefunds: money(before.bare), feeAll: money(before.feeAll) },
      /** The gateway group the report is narrowed to (empty: gateways in none), and all groups side by side. */
      group: chosen,
      groups,
      gateways,
      products,
      sources: { current: bySource(current.sources), previous: bySource(before.sources) },
    };
  }
}
