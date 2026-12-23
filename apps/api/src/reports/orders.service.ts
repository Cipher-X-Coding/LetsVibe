import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { matching, normalize } from './breakdown.service.js';
import { isoDay } from './jalali.js';
import type { Range } from './periods.js';
import { ReportService, wallClock, type ReportQuery, type ReportStore } from './report.service.js';

interface Gateway { name: string; paid: number; failed: number; cancelled: number; waiting: number; lost: number }
interface Pair { key: string; a: string; b: string; orders: number; ofA: number; ofB: number }

const describe = (r: Range) => ({ from: isoDay(r.from.day), to: isoDay(r.to.second > 0 ? r.to.day : r.to.day - 1) });
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
/** Pairs bought together fewer times than this are chance. */
const MIN_TOGETHER = 2;

/** Questions about orders as a whole: whether payments go through, and what is bought together. */
@Injectable()
export class OrderInsightService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(ReportService) private readonly reports: ReportService) {}

  /**
   * Of the orders placed in the range, how many each gateway brought to a sale. An order keeps only the
   * gateway of its last attempt, so a failure followed by success elsewhere counts once, as that success.
   */
  async gateways(list: ReportStore[], query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR') {
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const collect = async (pick: 'range' | 'earlier') => {
      const found = new Map<string, Gateway>();
      for (const s of scope.stores) {
        const range = s[pick];
        const sales = sql.join([...new Set([...s.store.saleStatuses, 'refunded'])].map((v) => sql`${v}`), sql`, `);
        const money = scope.currency === 'IR' ? sql`o.currency in ('IRT', 'IRR')` : sql`o.currency = ${scope.currency}`;
        const { rial } = this.reports.counted(s.store, s.tz, range, scope.currency);
        const { rows } = await this.db.execute<Record<string, string>>(sql`
          select o.payment_method as method,
            count(*) filter (where o.status in (${sales})) as paid,
            count(*) filter (where o.status = 'failed' and o.status not in (${sales})) as failed,
            count(*) filter (where o.status = 'cancelled' and o.status not in (${sales})) as cancelled,
            count(*) filter (where o.status in ('pending', 'on-hold') and o.status not in (${sales})) as waiting,
            coalesce(sum(o.total * ${rial}) filter (where o.status in ('failed', 'cancelled') and o.status not in (${sales})), 0) as lost
          from orders o where o.store_id = ${s.store.id} and not o.deleted and ${money}
            and o.created_at >= (${wallClock(range.from)}::timestamp at time zone ${s.tz})
            and o.created_at < (${wallClock(range.to)}::timestamp at time zone ${s.tz})
          group by 1`);
        for (const r of rows) {
          const name = normalize(r.method!) || 'نامشخص';
          const into = found.get(matching(name)) ?? { name, paid: 0, failed: 0, cancelled: 0, waiting: 0, lost: 0 };
          for (const field of ['paid', 'failed', 'cancelled', 'waiting', 'lost'] as const) into[field] += Number(r[field]);
          found.set(matching(name), into);
        }
      }
      return found;
    };
    const [now, then] = [await collect('range'), await collect('earlier')];
    // Orders still waiting are neither a success nor a failure yet.
    const rate = (g?: Gateway) => (g && g.paid + g.failed + g.cancelled > 0 ? percent(g.paid, g.paid + g.failed + g.cancelled) : null);
    const total = (map: Map<string, Gateway>) => [...map.values()].reduce((t, g) => ({
      name: '', paid: t.paid + g.paid, failed: t.failed + g.failed, cancelled: t.cancelled + g.cancelled, waiting: t.waiting + g.waiting, lost: t.lost + g.lost,
    }), { name: '', paid: 0, failed: 0, cancelled: 0, waiting: 0, lost: 0 });
    const output = (g: Gateway, before?: Gateway) => ({
      ...g, lost: Math.round((g.lost / scope.factor) * 100) / 100, rate: rate(g), previousRate: rate(before),
    });
    return {
      currency: scope.currency,
      shownCurrency: scope.shown,
      currencies: scope.currencies,
      period: describe(scope.stores[0]!.range),
      comparedPeriod: describe(scope.stores[0]!.earlier),
      total: output(total(now), total(then)),
      rows: [...now].map(([key, g]) => output(g, then.get(key)))
        .sort((a, b) => b.paid + b.failed + b.cancelled - (a.paid + a.failed + a.cancelled)),
    };
  }

  /** Pairs of products found in the same sold order. Variations count as their product. */
  async together(list: ReportStore[], query: ReportQuery, clock = new Date()) {
    const scope = await this.reports.scope(list, query, clock);
    const several = list.length > 1;
    const pairs: Pair[] = [];
    let orders = 0;
    let multiple = 0;
    for (const s of scope.stores) {
      const { sold } = this.reports.counted(s.store, s.tz, s.range, scope.currency);
      // One line per product and order; deleted products have no id and are left out.
      const lines = sql`select distinct o.order_id, i.product_id from orders o
        join order_items i on i.store_id = o.store_id and i.order_id = o.order_id where ${sold} and i.product_id > 0`;
      const [counts, found] = await Promise.all([
        this.db.execute<Record<string, string>>(sql`select count(*) as orders, count(*) filter (where n > 1) as multiple
          from (select order_id, count(*) as n from (${lines}) l group by 1) x`),
        this.db.execute<Record<string, string>>(sql`
          with lines as (${lines}),
          totals as (select product_id, count(*) as n from lines group by 1),
          pairs as (select a.product_id as a, b.product_id as b, count(*) as n from lines a
            join lines b on b.order_id = a.order_id and b.product_id > a.product_id
            group by 1, 2 having count(*) >= ${MIN_TOGETHER} order by 3 desc limit 50),
          names as (select distinct on (product_id) product_id, coalesce(nullif(product_name, ''), name) as name
            from order_items where store_id = ${s.store.id} order by product_id, order_id desc)
          select p.a as "idA", p.b as "idB", p.n as together, ta.n as "ofA", tb.n as "ofB", na.name as a, nb.name as b
          from pairs p join totals ta on ta.product_id = p.a join totals tb on tb.product_id = p.b
          join names na on na.product_id = p.a join names nb on nb.product_id = p.b`),
      ]);
      orders += Number(counts.rows[0]!.orders);
      multiple += Number(counts.rows[0]!.multiple);
      const suffix = several ? ` — ${s.store.name}` : '';
      for (const r of found.rows) {
        const together = Number(r.together);
        const sides = [{ name: r.a!, share: percent(together, Number(r.ofA)) }, { name: r.b!, share: percent(together, Number(r.ofB)) }];
        // Said from the side where it is the stronger habit: "of those who bought A, this many also took B".
        sides.sort((x, y) => y.share - x.share);
        pairs.push({ key: `${s.store.id}:${r.idA}:${r.idB}`, a: sides[0]!.name + suffix, b: sides[1]!.name, orders: together, ofA: sides[0]!.share, ofB: sides[1]!.share });
      }
    }
    return {
      period: describe(scope.stores[0]!.range),
      currency: scope.currency,
      currencies: scope.currencies,
      orders,
      /** Orders with more than one product, the only ones a pair can come from. */
      multiple,
      multipleShare: percent(multiple, orders),
      rows: pairs.sort((x, y) => y.orders - x.orders || y.ofA - x.ofA).slice(0, 50),
    };
  }
}
