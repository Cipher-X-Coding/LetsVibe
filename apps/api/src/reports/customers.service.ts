import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { gatewayGroups, matching } from './breakdown.service.js';
import { dayNumber, isoDay, monthStart, previousMonth } from './jalali.js';
import type { Moment, Range } from './periods.js';
import { phoneDigits } from '../search/text.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';
import { mean as meanValue, median as medianValue, relativeScores, rfmBand, RFM_BANDS, scoreDistribution } from './customer-analytics.js';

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

/** A first purchase is followed this long for a second one, so early and late customers compare fairly. */
const RETURN_DAYS = 90;
/** Fewer first buyers than this say nothing about a product. */
const FEWEST_BUYERS = 5;

/**
 * A regular customer is slipping when they have now stayed away twice as long as they usually do, and
 * at least this many days; after a year they count as gone.
 */
const SLIPPING_AFTER = 45;
const GONE_AFTER = 365;
/** A regular customer is due from this many days before their usual day, until they count as slipping. */
const DUE_BEFORE = 7;
/** Returns and cancellations are looked for this far back; this many of them, and this share, is a pattern. */
const TROUBLE_WITHIN = 365;
const TROUBLE_FEWEST = 2;
const TROUBLE_SHARE = 1 / 3;

/** `group` is the gateway group the order was paid through; empty when its gateway is in none. */
interface Purchase { id: string; day: number; second: number; amount: number; group: string }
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
      const { rows } = await this.db.execute<{ id: string; key: string; at: string; amount: string; method: string }>(sql`
        select o.order_id::text as id, o.customer_key as key, o.payment_method as method, to_char(${saleTime} at time zone ${s.tz}, 'YYYY-MM-DD HH24:MI:SS') as at,
          (o.total - coalesce((select sum(r.total) from refunds r where r.store_id = o.store_id and r.order_id = o.order_id), 0)) * ${rial} as amount
        from orders o where ${orders} order by ${saleTime}, o.order_id`);
      const customers = new Map<string, Customer>();
      const unknown: Purchase[] = [];
      for (const row of rows) {
        const [h, m, sec] = row.at.slice(11).split(':').map(Number);
        const purchase = { id: row.id, day: dayNumber(row.at.slice(0, 10)), second: h! * 3600 + m! * 60 + sec!, amount: Number(row.amount), group: matching(groupOf(row.method) ?? '') };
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
  async customers(list: ReportStore[], query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR', group?: string, includeNames = false) {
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

    // LTV is the lifetime order value after refunds. RFM uses the same history:
    // recency is days since the last purchase day, frequency is purchase days, and
    // monetary value is that same lifetime amount. Scores are relative to this selection.
    const valueRows = everyone.map((c) => ({
      customer: c,
      amount: c.orders.reduce((sum, order) => sum + order.amount, 0),
      recency: Math.max(0, today - c.days.at(-1)!),
      frequency: c.days.length,
    }));
    const recencyScores = relativeScores(valueRows.map((row) => row.recency), false);
    const frequencyScores = relativeScores(valueRows.map((row) => row.frequency));
    const monetaryScores = relativeScores(valueRows.map((row) => row.amount));
    const scored = valueRows.map((row, i) => ({
      ...row,
      rfm: {
        recency: recencyScores[i]!, frequency: frequencyScores[i]!, monetary: monetaryScores[i]!,
        total: recencyScores[i]! + frequencyScores[i]! + monetaryScores[i]!,
      },
    }));
    const storeNames = new Map(stores.map((s) => [s.store.id, s.store.name ?? '']));
    const customerNames = new Map<string, string>();
    if (includeNames) {
      // Names are only requested by the controller for members with customer lookup.
      for (const s of stores) {
        const found = await this.details(s.store.id);
        for (const c of s.customers) customerNames.set(`${s.store.id}:${c.key}`, found.get(c.key)?.name || 'بدون مشخصات');
      }
    }
    const top = includeNames ? [...scored].sort((a, b) => b.amount - a.amount || a.recency - b.recency).slice(0, 10).map((row) => ({
      key: `${row.customer.store}:${row.customer.key}`,
      name: customerNames.get(`${row.customer.store}:${row.customer.key}`) ?? 'بدون مشخصات',
      store: row.customer.store, storeName: storeNames.get(row.customer.store) ?? '',
      purchases: row.frequency, recency: row.recency, frequency: row.frequency,
      ltv: money(row.amount), rfm: row.rfm,
    })) : [];
    const ltvValues = scored.map((row) => money(row.amount));
    const totalValue = scored.reduce((sum, row) => sum + row.amount, 0);
    const rfm = {
      customers: scored.length,
      average: {
        recency: meanValue(recencyScores), frequency: meanValue(frequencyScores), monetary: meanValue(monetaryScores),
      },
      distribution: {
        recency: scoreDistribution(recencyScores), frequency: scoreDistribution(frequencyScores), monetary: scoreDistribution(monetaryScores),
      },
      bands: RFM_BANDS.map((band) => {
        const customers = scored.filter((row) => rfmBand(row.rfm.total).key === band.key).length;
        return { key: band.key, name: band.name, min: band.min, max: band.max, customers, share: percent(customers, scored.length) };
      }),
    };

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
      ltv: {
        customers: scored.length,
        total: money(totalValue),
        average: money(scored.length ? totalValue / scored.length : 0),
        median: medianValue(ltvValues),
        top,
      },
      rfm,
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

  /** What is in every order of a store, by order. */
  private async items(store: string) {
    const { rows } = await this.db.execute<{ order: string; product: string; name: string }>(sql`
      select order_id::text as "order", product_id::text as product, coalesce(nullif(product_name, ''), name) as name
      from order_items where store_id = ${store} order by order_id, item_id`);
    const byOrder = new Map<string, { product: string; name: string }[]>();
    for (const row of rows) byOrder.set(row.order, [...(byOrder.get(row.order) ?? []), row]);
    return byOrder;
  }

  /** The latest name, phone and email of each customer; only stores that send details have them. */
  /** Who was contacted in the last two weeks, so that the same person is not called again. */
  private async contacted(store: string, clock: Date) {
    const { rows } = await this.db.execute<{ person: string; at: string; by: string }>(sql`
      select f.person, f.at, coalesce(u.name, '') as by from followups f left join users u on u.id = f.user_id
      where f.store_id = ${store} and f.at >= ${new Date(clock.getTime() - 14 * 86_400_000).toISOString()} order by f.at`);
    return new Map(rows.map((r) => [r.person, { at: new Date(r.at).toISOString(), by: r.by }]));
  }

  private async details(store: string) {
    const { rows } = await this.db.execute<{ key: string; customer: { name: string; mobile: string; email: string } }>(sql`
      select distinct on (customer_key) customer_key as key, customer from orders
      where store_id = ${store} and not deleted and customer is not null and customer_key <> ''
      order by customer_key, created_at desc`);
    return new Map(rows.map((r) => [r.key, r.customer]));
  }

  private known(list: ReportStore[], group?: string) {
    const known = new Set(['', ...list.flatMap((s) => s.paymentGroups ?? []).map((g) => matching(g.name))]);
    return group !== undefined && known.has(group) ? group : null;
  }

  /**
   * For each product: of the customers whose first purchase had it, how many bought again within
   * RETURN_DAYS. Only those who started at least that long ago are counted.
   */
  async firstProducts(list: ReportStore[], query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR', group?: string) {
    const { scope, stores } = await this.history(list, query, clock, unitOfAll);
    const chosen = this.known(list, group);
    const total = { customers: 0, returned: 0 };
    const products = new Map<string, { name: string; customers: number; returned: number; waits: number[]; sales: number }>();
    for (const s of stores) {
      const items = await this.items(s.store.id);
      for (const c of s.customers) {
        const first = c.days[0]!;
        if ((chosen !== null && c.group !== chosen) || s.now.day - first < RETURN_DAYS) continue;
        const wait = c.days.length > 1 ? c.days[1]! - first : Infinity;
        const back = wait <= RETURN_DAYS;
        total.customers++;
        if (back) total.returned++;
        const bought = new Map(c.orders.filter((o) => o.day === first).flatMap((o) => items.get(o.id) ?? [])
          // A product since deleted has no number left to tell it apart by.
          .filter((i) => i.product !== '0').map((i) => [i.product, i.name]));
        const sales = c.orders.reduce((t, o) => t + o.amount, 0);
        for (const [product, name] of bought) {
          const key = `${s.store.id}:${product}`;
          let row = products.get(key);
          if (!row) products.set(key, (row = { name, customers: 0, returned: 0, waits: [], sales: 0 }));
          row.customers++;
          row.sales += sales;
          if (back) {
            row.returned++;
            row.waits.push(wait);
          }
        }
      }
    }
    return {
      currency: scope.currency,
      shownCurrency: scope.shown,
      days: RETURN_DAYS,
      fewest: FEWEST_BUYERS,
      customers: total.customers,
      rate: percent(total.returned, total.customers),
      products: [...products].filter(([, p]) => p.customers >= FEWEST_BUYERS)
        .map(([key, p]) => ({
          key, name: p.name, customers: p.customers, returned: p.returned, rate: percent(p.returned, p.customers),
          medianDays: median(p.waits), salesPerCustomer: Math.round((p.sales / p.customers / scope.factor) * 100) / 100,
        }))
        .sort((a, b) => b.rate - a.rate || b.customers - a.customers),
    };
  }

  /**
   * Regular customers who have stayed away much longer than usual (`slipping`), or whose usual time to
   * buy again has come and who are not that late yet (`due`); the biggest buyers first.
   */
  async slipping(
    list: ReportStore[], query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR', group?: string,
    kind: 'slipping' | 'due' = 'slipping', withRfm = false, amounts = true,
  ) {
    const { scope, stores } = await this.history(list, query, clock, unitOfAll);
    const chosen = this.known(list, group);
    // RFM is relative to the same complete customer history as the RFM tab.
    // It is optional so the ordinary follow-up lists keep their small payload.
    const scores = new Map<string, { recency: number; frequency: number; monetary: number; total: number; band: string }>();
    if (withRfm) {
      const today = Math.max(...stores.map((s) => s.now.day));
      const rows = stores.flatMap((s) => s.customers.filter((c) => chosen === null || c.group === chosen).map((c) => ({
        key: `${s.store.id}:${c.key}`,
        amount: c.orders.reduce((sum, order) => sum + order.amount, 0),
        recency: Math.max(0, today - c.days.at(-1)!),
        frequency: c.days.length,
      })));
      const recency = relativeScores(rows.map((row) => row.recency), false);
      const frequency = relativeScores(rows.map((row) => row.frequency));
      const monetary = relativeScores(rows.map((row) => row.amount));
      rows.forEach((row, index) => {
        const total = recency[index]! + frequency[index]! + monetary[index]!;
        scores.set(row.key, {
          recency: recency[index]!, frequency: frequency[index]!, monetary: monetary[index]!, total,
          band: rfmBand(total).key,
        });
      });
    }
    const people: { key: string; name: string; mobile: string; email: string; purchases: number; every: number; ago: number; last: string; items: string[]; sales?: number;
      store: string; person: string; followed?: { at: string; by: string }; rfm?: {
        recency: number; frequency: number; monetary?: number; total?: number; band?: string;
      } }[] = [];
    let withoutDetails = 0;
    for (const s of stores) {
      const [items, details, marks] = await Promise.all([this.items(s.store.id), this.details(s.store.id), this.contacted(s.store.id, clock)]);
      for (const c of s.customers) {
        if (c.days.length < 2 || (chosen !== null && c.group !== chosen)) continue;
        const every = median(c.days.slice(1).map((day, i) => day - c.days[i]!))!;
        const ago = s.now.day - c.days.at(-1)!;
        const late = Math.max(SLIPPING_AFTER, every * 2);
        if (ago > GONE_AFTER) continue;
        // Who buys several times a week has no day to be waited for.
        if (kind === 'slipping' ? ago <= late : ago > late || every < DUE_BEFORE || ago < Math.max(DUE_BEFORE, every - DUE_BEFORE)) continue;
        const found = details.get(c.key);
        if (!found) {
          withoutDetails++;
          continue;
        }
        const person = phoneDigits(found.mobile ?? '');
        people.push({
          store: s.store.id, person: person.length >= 7 ? person : '', followed: marks.get(person),
          key: `${s.store.id}:${c.key}`, name: found.name, mobile: found.mobile, email: found.email,
          purchases: c.days.length, every, ago, last: isoDay(c.days.at(-1)!),
          items: [...new Set(c.orders.filter((o) => o.day === c.days.at(-1)).flatMap((o) => items.get(o.id) ?? []).map((i) => i.name))],
          ...(amounts ? { sales: Math.round((c.orders.reduce((t, o) => t + o.amount, 0) / scope.factor) * 100) / 100 } : {}),
          ...(withRfm ? {
            rfm: amounts ? scores.get(`${s.store.id}:${c.key}`) : (() => {
              const score = scores.get(`${s.store.id}:${c.key}`)!;
              return { recency: score.recency, frequency: score.frequency };
            })(),
          } : {}),
        });
      }
    }
    // Ordering by hidden money would reveal it indirectly; use recency instead.
    return {
      currency: scope.currency, shownCurrency: scope.shown, withoutDetails,
      people: people.sort((a, b) => amounts ? (b.sales ?? 0) - (a.sales ?? 0) : b.ago - a.ago || a.key.localeCompare(b.key)),
    };
  }

  /**
   * Customers who often send goods back or cancel. A cancelled order with a purchase within a day of it
   * was tried again, not given up; a failed payment is the gateway's trouble and is not counted.
   */
  async troubled(list: ReportStore[], query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR') {
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const since = new Date(clock.getTime() - TROUBLE_WITHIN * 86_400_000).toISOString();
    const people: { key: string; name: string; mobile: string; email: string; returned: number; cancelled: number; kept: number; last: string; refunded: number }[] = [];
    let withoutDetails = 0;
    for (const s of scope.stores) {
      const { rial } = this.reports.counted(s.store, s.tz, s.range, scope.currency);
      const sales = new Set([...s.store.saleStatuses, 'refunded']);
      const { rows } = await this.db.execute<{ key: string; status: string; day: string; refunded: string; returned: boolean }>(sql`
        select o.customer_key as key, o.status, to_char(o.created_at at time zone ${s.tz}, 'YYYY-MM-DD') as day,
          coalesce(r.total, 0) * ${rial} as refunded, r.total is not null as returned
        from orders o left join (select order_id, sum(total) as total from refunds where store_id = ${s.store.id} group by 1) r
          on r.order_id = o.order_id
        where o.store_id = ${s.store.id} and not o.deleted and o.customer_key <> '' and o.created_at >= ${since}
        order by o.created_at`);
      const customers = new Map<string, typeof rows>();
      for (const row of rows) customers.set(row.key, [...(customers.get(row.key) ?? []), row]);
      const details = await this.details(s.store.id);
      for (const [key, theirs] of customers) {
        const back = theirs.filter((o) => sales.has(o.status) && (o.returned || o.status === 'refunded'));
        const bought = theirs.filter((o) => sales.has(o.status) && !back.includes(o));
        const days = [...bought, ...back].map((o) => dayNumber(o.day));
        const dropped = [...new Set(theirs.filter((o) => o.status === 'cancelled').map((o) => o.day))]
          .filter((day) => !days.some((d) => Math.abs(d - dayNumber(day)) <= 1));
        const trouble = back.length + dropped.length;
        if (trouble < TROUBLE_FEWEST || trouble / (trouble + bought.length) < TROUBLE_SHARE) continue;
        const found = details.get(key);
        if (!found) {
          withoutDetails++;
          continue;
        }
        people.push({
          key: `${s.store.id}:${key}`, name: found.name, mobile: found.mobile, email: found.email,
          returned: back.length, cancelled: dropped.length, kept: bought.length,
          last: [...back.map((o) => o.day), ...dropped].sort().at(-1)!,
          refunded: Math.round((back.reduce((t, o) => t + Number(o.refunded), 0) / scope.factor) * 100) / 100,
        });
      }
    }
    people.sort((a, b) => b.returned + b.cancelled - (a.returned + a.cancelled) || a.kept - b.kept);
    return { currency: scope.currency, shownCurrency: scope.shown, withoutDetails, people };
  }

  /** The people of one segment with their details, for the owner to contact. Stores must send details. */
  async members(list: ReportStore[], segment: SegmentKey, query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR', group?: string) {
    const { scope, stores } = await this.history(list, query, clock, unitOfAll);
    const today = Math.max(...stores.map((s) => s.now.day));
    const chosen = this.known(list, group);
    const people: { name: string; mobile: string; email: string; purchases: number; sales: number; last: string }[] = [];
    for (const s of stores) {
      const details = await this.details(s.store.id);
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
