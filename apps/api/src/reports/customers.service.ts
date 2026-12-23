import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { gatewayGroups, matching } from './breakdown.service.js';
import { dayNumber, isoDay, monthStart, previousMonth } from './jalali.js';
import type { Moment, Range } from './periods.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';

/** How far back months are shown. */
const MONTHS_BACK = 12;

/**
 * Where a customer stands today, from how often they have bought and how long ago.
 * Every customer is in exactly one; the first that fits wins.
 */
export const SEGMENTS = [
  { key: 'loyal', name: 'وفادار', rule: '۳ خرید یا بیشتر، آخرین در ۹۰ روز اخیر', fits: (n: number, ago: number) => n >= 3 && ago <= 90 },
  { key: 'repeat', name: 'دوباره خریده', rule: '۲ خرید، آخرین در ۹۰ روز اخیر', fits: (n: number, ago: number) => n === 2 && ago <= 90 },
  { key: 'new', name: 'تازه', rule: 'یک خرید، در ۹۰ روز اخیر', fits: (n: number, ago: number) => n === 1 && ago <= 90 },
  { key: 'atRisk', name: 'در خطر رفتن', rule: 'چند بار خریده، ولی ۳ ماه تا یک سال است نیامده', fits: (n: number, ago: number) => n >= 2 && ago <= 365 },
  { key: 'cooling', name: 'یک‌بارخرید رو به فراموشی', rule: 'یک خرید، ۳ تا ۶ ماه پیش', fits: (n: number, ago: number) => n === 1 && ago <= 180 },
  { key: 'lost', name: 'از دست رفته', rule: 'مدت زیادی است نیامده‌اند', fits: () => true },
] as const;
export type SegmentKey = (typeof SEGMENTS)[number]['key'];

/** Days between a customer's first and second purchase; each bucket ends at its number. */
const GAPS = [7, 30, 60, 90, 180, Infinity];

/** `group` is the gateway group the order was paid through; empty when its gateway is in none. */
interface Purchase { day: number; second: number; amount: number; group: string }
export interface Customer {
  store: string;
  key: string;
  /** Oldest first. */
  orders: Purchase[];
  /** The days they bought on: several orders on one day are one purchase. */
  days: number[];
  /** The gateway group of their first purchase: where they came from. Each customer is in one. */
  group: string;
}

const stamp = (m: Moment) => m.day * 86_400 + m.second;
const within = (p: Purchase, r: Range) => stamp(p) >= stamp(r.from) && stamp(p) < stamp(r.to);
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
/** The wait in the middle, or null when there are none. */
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length ? Math.round(sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2) : null;
};

export const segmentOf = (customer: Customer, today: number) =>
  SEGMENTS.find((s) => s.fits(customer.days.length, today - customer.days.at(-1)!))!.key;

@Injectable()
export class CustomerService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(ReportService) private readonly reports: ReportService) {}

  /**
   * Every customer of the stores with all their sales, in each store's own time. A customer is known only
   * within one store, by the keyed hash of their phone or email; orders with neither are returned apart.
   */
  async history(list: ReportStore[], query: ReportQuery, clock: Date, unitOfAll?: 'IRT' | 'IRR') {
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const stores = await Promise.all(scope.stores.map(async (s) => {
      const { orders, rial, saleTime } = this.reports.counted(s.store, s.tz, s.range, scope.currency);
      const groupOf = gatewayGroups(s.store);
      const { rows } = await this.db.execute<{ key: string; at: string; amount: string; method: string }>(sql`
        select o.customer_key as key, o.payment_method as method, to_char(${saleTime} at time zone ${s.tz}, 'YYYY-MM-DD HH24:MI:SS') as at,
          (o.total - coalesce((select sum(r.total) from refunds r where r.store_id = o.store_id and r.order_id = o.order_id), 0)) * ${rial} as amount
        from orders o where ${orders} order by ${saleTime}, o.order_id`);
      const customers = new Map<string, Customer>();
      const unknown: Purchase[] = [];
      for (const row of rows) {
        const [h, m, sec] = row.at.slice(11).split(':').map(Number);
        const purchase = { day: dayNumber(row.at.slice(0, 10)), second: h! * 3600 + m! * 60 + sec!, amount: Number(row.amount), group: matching(groupOf(row.method) ?? '') };
        if (!row.key) {
          unknown.push(purchase);
          continue;
        }
        let customer = customers.get(row.key);
        if (!customer) customers.set(row.key, (customer = { store: s.store.id, key: row.key, orders: [], days: [], group: purchase.group }));
        customer.orders.push(purchase);
        if (customer.days.at(-1) !== purchase.day) customer.days.push(purchase.day);
      }
      return { ...s, customers: [...customers.values()], unknown };
    }));
    return { scope, stores };
  }

  /**
   * With `group` (a key of `groups`, empty for gateways in no group) the report is of the customers who
   * came in through it, with all their purchases however they paid. An unknown key means everyone.
   */
  async customers(list: ReportStore[], query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR', group?: string) {
    const { scope, stores } = await this.history(list, query, clock, unitOfAll);
    const money = (v: number) => Math.round((v / scope.factor) * 100) / 100;
    const today = Math.max(...stores.map((s) => s.now.day));
    const all = stores.flatMap((s) => s.customers);
    const names = new Map(list.flatMap((s) => s.paymentGroups ?? []).map((g) => [matching(g.name), g.name]));
    // Customers in no group get their own column, only when there are any.
    if (names.size && all.some((c) => c.group === '')) names.set('', 'بدون دسته');
    const chosen = group !== undefined && names.has(group) ? group : null;
    const picked = (c: { group: string }) => chosen === null || c.group === chosen;
    const everyone = all.filter(picked);

    /** New: their first purchase ever falls in the range. Returning: they had bought before it. */
    const split = (pick: 'range' | 'earlier') => {
      const sum = { new: { customers: 0, orders: 0, sales: 0 }, returning: { customers: 0, orders: 0, sales: 0 }, unknown: { orders: 0, sales: 0 } };
      for (const s of stores) {
        const range = s[pick];
        for (const c of s.customers.filter(picked)) {
          const inside = c.orders.filter((o) => within(o, range));
          if (!inside.length) continue;
          const side = within(c.orders[0]!, range) ? sum.new : sum.returning;
          side.customers++;
          side.orders += inside.length;
          side.sales += inside.reduce((t, o) => t + o.amount, 0);
        }
        for (const o of s.unknown.filter((o) => picked(o) && within(o, range))) {
          sum.unknown.orders++;
          sum.unknown.sales += o.amount;
        }
      }
      for (const side of Object.values(sum)) side.sales = money(side.sales);
      return sum;
    };

    // The last months, oldest first, and no further back than the first sale there is.
    const first = everyone.reduce((min, c) => Math.min(min, c.days[0]!), today);
    const months = [monthStart(today)];
    while (months.length < MONTHS_BACK && months[0]! > first) months.unshift(previousMonth(months[0]!));
    const index = new Map(months.map((m, i) => [m, i]));
    const trend = months.map((m) => ({ month: isoDay(m), newCustomers: 0, returningCustomers: 0, newSales: 0, returningSales: 0 }));
    const cohorts = months.map((m, i) => ({ month: isoDay(m), customers: 0, returned: months.slice(i + 1).map(() => 0) }));

    const gaps = GAPS.map(() => 0);
    const waits: number[] = [];
    const bought = [0, 0, 0, 0];
    const segments = new Map(SEGMENTS.map((s) => [s.key, { customers: 0, sales: 0, ago: 0 }]));

    for (const c of everyone) {
      const joined = monthStart(c.days[0]!);
      const cohort = index.get(joined);
      const seen = new Map<number, number>();
      for (const o of c.orders) {
        const at = index.get(monthStart(o.day));
        if (at !== undefined) seen.set(at, (seen.get(at) ?? 0) + o.amount);
      }
      for (const [at, sales] of seen) {
        const isNew = joined === months[at];
        trend[at]![isNew ? 'newCustomers' : 'returningCustomers']++;
        trend[at]![isNew ? 'newSales' : 'returningSales'] += sales;
        if (cohort !== undefined && at > cohort) cohorts[cohort]!.returned[at - cohort - 1]!++;
      }
      if (cohort !== undefined) cohorts[cohort]!.customers++;

      bought[Math.min(c.days.length, 4) - 1]!++;
      if (c.days.length > 1) {
        const wait = c.days[1]! - c.days[0]!;
        waits.push(wait);
        gaps[GAPS.findIndex((limit) => wait <= limit)]!++;
      }
      const segment = segments.get(segmentOf(c, today))!;
      segment.customers++;
      segment.sales += c.orders.reduce((t, o) => t + o.amount, 0);
      segment.ago += today - c.days.at(-1)!;
    }

    /** The groups side by side, always of all customers, whichever one is picked. */
    const groups = [...names].map(([key, name]) => {
      const sum = { customers: 0, again: 0, waits: [] as number[], newCustomers: 0, returningCustomers: 0, sales: 0 };
      for (const s of stores) {
        for (const c of s.customers) {
          if (c.group !== key) continue;
          sum.customers++;
          if (c.days.length > 1) {
            sum.again++;
            sum.waits.push(c.days[1]! - c.days[0]!);
          }
          if (c.orders.some((o) => within(o, s.range))) sum[within(c.orders[0]!, s.range) ? 'newCustomers' : 'returningCustomers']++;
          sum.sales += c.orders.reduce((t, o) => t + o.amount, 0);
        }
      }
      return {
        key, name,
        customers: sum.customers,
        share: percent(sum.customers, all.length),
        again: percent(sum.again, sum.customers),
        medianDays: median(sum.waits),
        newCustomers: sum.newCustomers,
        returningCustomers: sum.returningCustomers,
        sales: money(sum.sales),
        salesPerCustomer: money(sum.customers ? sum.sales / sum.customers : 0),
      };
    });

    const { range, earlier } = scope.stores[0]!;
    const describe = (r: Range) => ({ from: isoDay(r.from.day), to: isoDay(r.to.second > 0 ? r.to.day : r.to.day - 1) });
    return {
      currency: scope.currency,
      shownCurrency: scope.shown,
      currencies: scope.currencies,
      period: describe(range),
      comparedPeriod: describe(earlier),
      /** The first sale the server has; anyone who bought only before it looks new. */
      since: all.length ? isoDay(all.reduce((min, c) => Math.min(min, c.days[0]!), today)) : null,
      group: chosen,
      groups,
      current: split('range'),
      previous: split('earlier'),
      trend: trend.map((t) => ({ ...t, newSales: money(t.newSales), returningSales: money(t.returningSales) })),
      cohorts: cohorts.map((c) => ({ month: c.month, customers: c.customers, returned: c.returned.map((n) => percent(n, c.customers)) })),
      total: everyone.length,
      /** How many bought once, twice, three times, and four or more. */
      bought,
      secondPurchase: {
        customers: waits.length,
        medianDays: median(waits),
        /** Upper limits in days; the last has none. */
        buckets: gaps.map((customers, i) => ({ upTo: Number.isFinite(GAPS[i]) ? GAPS[i]! : null, customers, share: percent(customers, waits.length) })),
      },
      segments: SEGMENTS.map(({ key, name, rule }) => {
        const s = segments.get(key)!;
        return { key, name, rule, customers: s.customers, share: percent(s.customers, everyone.length), sales: money(s.sales), daysSince: s.customers ? Math.round(s.ago / s.customers) : 0 };
      }),
    };
  }

  /** The people of one segment with their details, for the owner to contact. Stores must send details. */
  async members(list: ReportStore[], segment: SegmentKey, query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR', group?: string) {
    const { scope, stores } = await this.history(list, query, clock, unitOfAll);
    const today = Math.max(...stores.map((s) => s.now.day));
    const known = new Set(['', ...list.flatMap((s) => s.paymentGroups ?? []).map((g) => matching(g.name))]);
    const chosen = group !== undefined && known.has(group) ? group : null;
    const people: { name: string; mobile: string; email: string; purchases: number; sales: number; last: string }[] = [];
    for (const s of stores) {
      const { rows } = await this.db.execute<{ key: string; customer: { name: string; mobile: string; email: string } }>(sql`
        select distinct on (customer_key) customer_key as key, customer from orders
        where store_id = ${s.store.id} and not deleted and customer is not null and customer_key <> ''
        order by customer_key, created_at desc`);
      const details = new Map(rows.map((r) => [r.key, r.customer]));
      for (const c of s.customers) {
        const found = details.get(c.key);
        if (!found || (chosen !== null && c.group !== chosen) || segmentOf(c, today) !== segment) continue;
        people.push({
          name: found.name, mobile: found.mobile, email: found.email, purchases: c.days.length,
          sales: Math.round((c.orders.reduce((t, o) => t + o.amount, 0) / scope.factor) * 100) / 100,
          last: isoDay(c.days.at(-1)!),
        });
      }
    }
    return { shownCurrency: scope.shown, people: people.sort((a, b) => b.sales - a.sales) };
  }
}
