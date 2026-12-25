import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import type { StorePaymentGroup } from '../db/schema.js';
import { isoDay, dayNumber } from './jalali.js';
import {
  autoUnit, bucketOf, buckets, compareRange, currentRange, type Compare, type Moment, type Preset, type Range, type Unit,
} from './periods.js';

export interface ReportStore {
  id: string;
  name?: string;
  currency: string;
  timezone: string;
  saleStatuses: string[];
  displayUnit: 'IRT' | 'IRR' | null;
  paymentGroups?: StorePaymentGroup[];
  /** The owner's monthly goals; optional because reports also use lightweight store objects. */
  monthlyTarget?: { amount: number; currency: string } | null;
  monthlyQuantityTarget?: number | string | null;
  /** Set to report on part of the store only: orders paid through these gateways, as the orders name them. */
  only?: string[];
  gatewayFees?: { gateway: string; percent: number; tax?: number; earlier?: { before: string; percent: number; tax?: number }[] }[];
}
export interface ReportQuery {
  preset: Preset;
  from?: string;
  to?: string;
  compare: Compare;
  unit?: Unit;
  currency?: string;
}

/** Sums that can be added across chart points. */
export const ZERO = {
  orders: 0, items: 0, sales: 0, total: 0, discount: 0, tax: 0, shipping: 0,
  refunded: 0, refundedNet: 0, refundedTax: 0, refundedShipping: 0, refundedItems: 0,
};
export type Sums = typeof ZERO;

/** Toman and Rial are one money; every other currency is reported on its own. */
const IRANIAN = ['IRT', 'IRR'];
export const group = (currency: string) => (IRANIAN.includes(currency) ? 'IR' : currency);

export interface Metrics {
  netSales: number; total: number; orders: number; averageOrder: number; items: number;
  discount: number; refunds: number; tax: number; shipping: number;
}

export function metrics(s: Sums, factor: number): Metrics {
  const money = (v: number) => Math.round((v / factor) * 100) / 100;
  return {
    netSales: money(s.sales - s.refundedNet),
    total: money(s.total - s.refunded),
    orders: s.orders,
    // Order value as placed: items after discounts, before any later refund.
    averageOrder: s.orders ? money(s.sales / s.orders) : 0,
    items: s.items - s.refundedItems,
    discount: money(s.discount),
    refunds: money(s.refunded),
    tax: money(s.tax - s.refundedTax),
    shipping: money(s.shipping - s.refundedShipping),
  };
}

/** WordPress sends either a zone name or a fixed offset such as +03:30. */
export function zone(timezone: string): { sql: SQL; name: string } {
  // PostgreSQL reads offset *strings* with the opposite sign, so they are passed as intervals.
  if (/^[+-]\d{2}:\d{2}$/.test(timezone)) return { sql: sql`${timezone}::interval`, name: timezone };
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return { sql: sql`${timezone}::text`, name: timezone };
  } catch {
    return { sql: sql`'UTC'::text`, name: 'UTC' };
  }
}

export const wallClock = (m: Moment) => `${isoDay(m.day)} ${new Date(m.second * 1000).toISOString().slice(11, 19)}`;

@Injectable()
export class ReportService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Everything a report over one or several stores needs: the periods (in each store's own time),
   * the money to report in, and the SQL that selects the counted orders.
   * `unitOfAll` is the Toman/Rial choice for the combined view.
   */
  async scope(list: ReportStore[], query: ReportQuery, clock: Date, unitOfAll?: 'IRT' | 'IRR') {
    const found = await Promise.all(list.map((s) => this.currencies(s.id)));
    const own = list.map((s) => group(s.currency));
    const currencies = [...new Set([...found.flat().map(group), ...own])];
    const preferred = own.includes('IR') ? 'IR' : own[0]!;
    const currency = query.currency && currencies.includes(query.currency) ? query.currency : preferred;
    // Iranian amounts are added up in Rial and then shown in the chosen unit.
    const single = list.length === 1 ? list[0]! : undefined;
    const shown = currency !== 'IR' ? currency
      : single ? single.displayUnit ?? (single.currency === 'IRR' ? 'IRR' : 'IRT') : unitOfAll ?? 'IRT';

    const stores = await Promise.all(list.map(async (store) => {
      const tz = zone(store.timezone);
      const now = await this.localTime(tz.sql, clock);
      const custom = query.preset === 'custom' ? { from: dayNumber(query.from!), to: dayNumber(query.to!) } : undefined;
      const range = currentRange(query.preset, now, custom);
      return { store, tz: tz.sql, now, range, earlier: compareRange(query.preset, query.compare, range, now) };
    }));
    return { stores, currency, currencies, shown, factor: shown === 'IRT' ? 10 : 1 };
  }

  /** SQL pieces shared by every query over the sales of one store. */
  counted(store: ReportStore, tz: SQL, range: Range, currency: string) {
    const from = sql`(${wallClock(range.from)}::timestamp at time zone ${tz})`;
    const to = sql`(${wallClock(range.to)}::timestamp at time zone ${tz})`;
    // A fully refunded order stays a sale; its refund is subtracted on the refund's date.
    const statuses = sql.join([...new Set([...store.saleStatuses, 'refunded'])].map((s) => sql`${s}`), sql`, `);
    const through = !store.only ? sql`true` : store.only.length
      ? sql`o.payment_method in (${sql.join(store.only.map((m) => sql`${m}`), sql`, `)})` : sql`false`;
    const orders = sql`o.store_id = ${store.id} and not o.deleted and o.status in (${statuses}) and ${through}
      and ${currency === 'IR' ? sql`o.currency in ('IRT', 'IRR')` : sql`o.currency = ${currency}`}`;
    const rial = currency === 'IR' ? sql`(case o.currency when 'IRT' then 10 else 1 end)` : sql`1`;
    const saleTime = sql`coalesce(o.paid_at, o.created_at)`;
    return {
      orders, rial, saleTime,
      sold: sql`${orders} and ${saleTime} >= ${from} and ${saleTime} < ${to}`,
      refunded: sql`r.store_id = ${store.id} and ${orders} and r.created_at >= ${from} and r.created_at < ${to}`,
    };
  }

  /** Period and currency labels, without running the aggregate report. */
  describe(scope: Awaited<ReturnType<ReportService['scope']>>) {
    const first = scope.stores[0]!;
    const describe = (r: Range) => ({ from: isoDay(r.from.day), to: isoDay(r.to.second > 0 ? r.to.day : r.to.day - 1) });
    return {
      currency: scope.currency,
      shownCurrency: scope.shown,
      currencies: scope.currencies,
      period: describe(first.range),
      comparedPeriod: describe(first.earlier),
    };
  }

  async report(input: ReportStore | ReportStore[], query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR') {
    const scope = await this.scope(Array.isArray(input) ? input : [input], query, clock, unitOfAll);
    const { factor, currency } = scope;
    const first = scope.stores[0]!;
    const unit = query.unit ?? autoUnit(first.range);
    const parts = await Promise.all(scope.stores.map(async (s) => ({
      store: s.store,
      current: await this.sums(s.store, s.tz, s.range, currency),
      before: await this.sums(s.store, s.tz, s.earlier, currency),
    })));
    type Rows = (typeof parts)[number]['current'];

    const series = (data: Rows, within: Range) => {
      const byKey = new Map<string, Sums>();
      for (const row of data) add(byKey, bucketOf(unit, row.day, row.hour), row.sums);
      return buckets(unit, within).map((b) => ({
        day: isoDay(b.day), hour: unit === 'hour' ? b.hour : undefined, ...metrics(byKey.get(b.key) ?? ZERO, factor),
      }));
    };
    const sum = (data: Rows) => {
      const all = new Map<string, Sums>();
      for (const row of data) add(all, '', row.sums);
      return metrics(all.get('') ?? ZERO, factor);
    };
    const current = parts.flatMap((p) => p.current);
    const before = parts.flatMap((p) => p.before);

    return {
      unit,
      ...this.describe(scope),
      totals: sum(current),
      previousTotals: sum(before),
      series: series(current, first.range),
      previousSeries: series(before, first.earlier),
      stores: parts.map((p) => ({ id: p.store.id, name: p.store.name ?? '', totals: sum(p.current), previousTotals: sum(p.before) })),
    };
  }

  async localTime(tz: SQL, clock: Date): Promise<Moment> {
    const { rows } = await this.db.execute<{ day: string; second: number }>(sql`
      select to_char(t, 'YYYY-MM-DD') as day, floor(extract(epoch from t::time))::int as second
      from (select ${clock.toISOString()}::timestamptz at time zone ${tz} as t) x`);
    return { day: dayNumber(rows[0]!.day), second: rows[0]!.second };
  }

  private async currencies(storeId: string): Promise<string[]> {
    const { rows } = await this.db.execute<{ currency: string }>(sql`
      select distinct currency from orders where store_id = ${storeId} and not deleted`);
    return rows.map((r) => r.currency).sort();
  }

  /** The gateway names as the orders actually recorded them, including differently typed Persian text. */
  async paymentMethods(storeId: string): Promise<string[]> {
    const { rows } = await this.db.execute<{ method: string }>(sql`
      select distinct payment_method as method from orders where store_id = ${storeId}`);
    return rows.map((r) => r.method);
  }

  /** Hourly sums of one range: sales by the sale date of the order, refunds by their own date. */
  async sums(store: ReportStore, tz: SQL, range: Range, currency: string) {
    const { rial, saleTime, sold, refunded } = this.counted(store, tz, range, currency);
    const bucket = (time: SQL) => sql`to_char(${time} at time zone ${tz}, 'YYYY-MM-DD') as day,
      extract(hour from ${time} at time zone ${tz})::int as hour`;

    const queries = [
      sql`select ${bucket(saleTime)}, count(*) as orders,
          sum(o.total * ${rial}) as total, sum(o.total_tax * ${rial}) as tax,
          sum(o.shipping_total * ${rial}) as shipping, sum(o.discount_total * ${rial}) as discount
        from orders o where ${sold}
        group by 1, 2`,
      sql`select ${bucket(saleTime)}, sum(i.total * ${rial}) as sales, sum(i.quantity) as items
        from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
        where ${sold}
        group by 1, 2`,
      sql`select ${bucket(sql`r.created_at`)},
          sum(r.total * ${rial}) as refunded, sum(r.tax * ${rial}) as "refundedTax",
          sum(r.shipping * ${rial}) as "refundedShipping",
          sum((r.total - r.tax - r.shipping) * ${rial}) as "refundedNet",
          sum((select coalesce(sum((x->>'quantity')::numeric), 0) from jsonb_array_elements(r.items) x)) as "refundedItems"
        from refunds r join orders o on o.store_id = r.store_id and o.order_id = r.order_id
        where ${refunded}
        group by 1, 2`,
    ];
    const results = await Promise.all(queries.map((q) => this.db.execute<Record<string, unknown>>(q)));
    return results.flatMap(({ rows }) => rows.map(({ day, hour, ...values }) => ({
      day: dayNumber(day as string),
      hour: hour as number,
      sums: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Number(v)])) as Partial<Sums>,
    })));
  }
}

function add(map: Map<string, Sums>, key: string, values: Partial<Sums>): void {
  const target = map.get(key) ?? { ...ZERO };
  for (const [name, value] of Object.entries(values)) target[name as keyof Sums] += value;
  map.set(key, target);
}
