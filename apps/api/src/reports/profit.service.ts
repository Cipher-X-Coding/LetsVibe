import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { isoDay } from './jalali.js';
import { gatewayGroups, matching } from './breakdown.service.js';
import type { Range } from './periods.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';

/** What was sold of one thing, what of it has a known cost, and that cost. Money is in the scope's smallest unit. */
interface Sum {
  quantity: number; sales: number;
  /** The part of the sales whose cost is known, the only part profit can be told of. */
  costedSales: number; cost: number;
  unknownQuantity: number; estimatedSales: number; zeroQuantity: number;
}
const empty = (): Sum => ({ quantity: 0, sales: 0, costedSales: 0, cost: 0, unknownQuantity: 0, estimatedSales: 0, zeroQuantity: 0 });
const FIELDS = Object.keys(empty()) as (keyof Sum)[];
const addTo = (into: Sum, from: Sum) => { for (const f of FIELDS) into[f] += from[f]; };

interface Item extends Sum { name: string }
interface Product extends Item { key: string; variations: Map<string, Item> }
interface Totals { total: Sum; bare: number }

const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

/**
 * Gross profit of the goods sold in a range: what the lines brought in (after discounts, without tax,
 * shipping or fees) less what they cost. What came back is taken off the line it was sold on, whenever it
 * came back. A line without a known cost is left out of profit and counted apart, never taken as free.
 * Each order belongs to the owner's group of the gateway it was paid through, as in the other reports.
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
      /** Of every group, whichever one is picked. */
      const groups = new Map<string, Totals>();
      const inGroup = (key: string) => groups.get(key) ?? groups.set(key, { total: empty(), bare: 0 }).get(key)!;
      for (const s of scope.stores) {
        const { sold, rial } = this.reports.counted(s.store, s.tz, s[pick], scope.currency);
        const groupOf = gatewayGroups(s.store);
        const [lines, amounts] = await Promise.all([
          // Refunded lines name a product and variation, not an order line, so both sides are summed to that first.
          this.db.execute<Record<string, string>>(sql`
            with lines as (
              select o.order_id, o.status, max(o.payment_method) as method, ${rial} as factor, i.product_id, i.variation_id, max(i.name) as name,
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
              left join back b on b.order_id = l.order_id and b.product_id = l.product_id and b.variation_id = l.variation_id)
            select method, product_id as id, variation_id as variation, max(name) as name, max(product) as product,
              sum(quantity * pieces) as quantity, sum(sales * money) as sales,
              sum(costed_sales * money) as "costedSales", sum(cost * pieces) as cost,
              sum((quantity - costed_quantity) * pieces) as "unknownQuantity",
              sum(estimated_sales * money) as "estimatedSales", sum(zero_quantity * pieces) as "zeroQuantity"
            from kept group by method, product_id, variation_id, case when product_id = 0 then name end
            order by max(order_id)`),
          // Money given back without naming a product comes off the whole profit.
          this.db.execute<{ method: string; amount: string }>(sql`
            select o.payment_method as method, coalesce(sum((r.total - r.tax - r.shipping) * ${rial}), 0) as amount
            from orders o join refunds r on r.store_id = o.store_id and r.order_id = o.order_id
            where ${sold} and o.status <> 'refunded' and jsonb_array_length(r.items) = 0
            group by o.payment_method`),
        ]);
        for (const r of amounts.rows) {
          const key = matching(groupOf(r.method) ?? '');
          inGroup(key).bare += Number(r.amount);
          if (chosen === null || chosen === key) bare += Number(r.amount);
        }
        const suffix = several ? ` — ${s.store.name}` : '';
        for (const r of lines.rows) {
          const sum = Object.fromEntries(FIELDS.map((f) => [f, Number(r[f])])) as unknown as Sum;
          const paid = matching(groupOf(r.method!) ?? '');
          addTo(inGroup(paid).total, sum);
          if (chosen !== null && chosen !== paid) continue;
          addTo(total, sum);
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
      return { total, products, bare, groups };
    };
    const [current, before] = [await collect('range'), await collect('earlier')];

    const figures = (s: Sum, bare = 0) => {
      const profit = s.costedSales - s.cost - bare;
      return {
        quantity: Math.round(s.quantity * 100) / 100,
        sales: money(s.sales),
        costedSales: money(s.costedSales),
        cost: money(s.cost),
        profit: money(profit),
        /** Of the sales whose cost is known. */
        margin: percent(profit, s.costedSales),
        unknownQuantity: Math.round(s.unknownQuantity * 100) / 100,
        unknownSales: money(s.sales - s.costedSales),
        estimatedShare: percent(s.estimatedSales, s.costedSales),
        zeroQuantity: Math.round(s.zeroQuantity * 100) / 100,
      };
    };

    // Gateways in no group get their own row, only when something was sold through them.
    if (names.size && (current.groups.has('') || chosen === '')) names.set('', 'بدون دسته');
    const nothing: Totals = { total: empty(), bare: 0 };
    const groups = [...names].map(([key, name]) => {
      const now = current.groups.get(key) ?? nothing;
      const earlier = before.groups.get(key) ?? nothing;
      return { key, name, ...figures(now.total, now.bare), previousProfit: figures(earlier.total, earlier.bare).profit };
    });

    const products = [...current.products.values()]
      .filter((p) => p.quantity > 0 || p.sales !== 0)
      .map((p) => {
        const earlier = before.products.get(p.key);
        return {
          key: p.key, name: p.name, ...figures(p),
          previousProfit: money(earlier ? earlier.costedSales - earlier.cost : 0),
          variations: [...p.variations.values()].map((v) => ({ name: v.name, ...figures(v) })).sort((a, b) => b.profit - a.profit),
        };
      })
      .sort((a, b) => b.profit - a.profit || b.sales - a.sales);

    const { range, earlier } = scope.stores[0]!;
    const describe = (r: Range) => ({ from: isoDay(r.from.day), to: isoDay(r.to.second > 0 ? r.to.day : r.to.day - 1) });
    return {
      currency: scope.currency,
      shownCurrency: scope.shown,
      currencies: scope.currencies,
      period: describe(range),
      comparedPeriod: describe(earlier),
      current: { ...figures(current.total, current.bare), bareRefunds: money(current.bare) },
      previous: { ...figures(before.total, before.bare), bareRefunds: money(before.bare) },
      /** The gateway group the report is narrowed to (empty: gateways in none), and all groups side by side. */
      group: chosen,
      groups,
      products,
    };
  }
}
