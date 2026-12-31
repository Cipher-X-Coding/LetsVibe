import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import type { StorePaymentGroup } from '../db/schema.js';
import { isoDay, dayNumber } from './jalali.js';
import {
  autoUnit, bucketOf, buckets, compareRange, currentRange, type Compare, type Moment, type Preset, type Range, type Unit,
} from './periods.js';
import { zone } from './timezone.js';

export { zone } from './timezone.js';

export interface ReportStore {
  id: string;
  name?: string;
  currency: string;
  timezone: string;
  /** Customer details are returned only when this store has PII enabled. */
  piiEnabled?: boolean;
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

/** One product line in a chart bucket. Refund-only buckets have no purchased lines. */
export interface BucketItem {
  store: string;
  storeName: string;
  product: string;
  variation: string;
  productId: string;
  variationId: string;
  attributes: { name: string; value: string }[];
  quantity: number;
  orders: number;
  amount: number;
}

/** One purchased line behind a chart point, without the aggregate report fields. */
export interface BucketOrder {
  store: string;
  product: string;
  customerName: string | null;
  /** The sale instant in UTC; format it in `timeZone` for the shopper's store. */
  at: string;
  timeZone: string;
}

/** A recent order for the full-screen store display. Identifying fields are
 * only built for callers who already have the lookup section. */
export interface DisplayOrder {
  key: string;
  store: string;
  storeName: string;
  number: string;
  status: string;
  at: string;
  timeZone: string;
  customerName: string | null;
  products: string[];
  currency: string;
  amount?: number;
}

export interface DisplayOptions {
  catalog: boolean;
  people: boolean;
  amounts: boolean;
  limit?: number;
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

  /** The sale predicate shared by reports and the live display. */
  private saleParts(store: ReportStore) {
    // A fully refunded order stays a sale; its refund is subtracted on the refund's date.
    const statuses = sql.join([...new Set([...store.saleStatuses, 'refunded'])].map((s) => sql`${s}`), sql`, `);
    const through = !store.only ? sql`true` : store.only.length
      ? sql`o.payment_method in (${sql.join(store.only.map((m) => sql`${m}`), sql`, `)})` : sql`false`;
    return {
      orders: sql`o.store_id = ${store.id} and not o.deleted and o.status in (${statuses}) and ${through}`,
      saleTime: sql`coalesce(o.paid_at, o.created_at)`,
    };
  }

  /** SQL pieces shared by every query over the sales of one store. */
  counted(store: ReportStore, tz: SQL, range: Range, currency: string) {
    const from = sql`(${wallClock(range.from)}::timestamp at time zone ${tz})`;
    const to = sql`(${wallClock(range.to)}::timestamp at time zone ${tz})`;
    const { orders: base, saleTime } = this.saleParts(store);
    const orders = sql`${base} and ${currency === 'IR' ? sql`o.currency in ('IRT', 'IRR')` : sql`o.currency = ${currency}`}`;
    const rial = currency === 'IR' ? sql`(case o.currency when 'IRT' then 10 else 1 end)` : sql`1`;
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

  /**
   * The purchased lines behind one chart point. The bucket number is the same
   * zero-based position as in `report().series`; each store keeps its own zone.
   */
  async bucketItems(
    input: ReportStore | ReportStore[], query: ReportQuery, clock: Date, unitOfAll: 'IRT' | 'IRR' | undefined,
    index: number,
  ): Promise<BucketItem[]> {
    const scope = await this.scope(Array.isArray(input) ? input : [input], query, clock, unitOfAll);
    const first = scope.stores[0]!;
    const unit = query.unit ?? autoUnit(first.range);
    const target = buckets(unit, first.range)[index];
    if (!target) return [];
    const key = bucketOf(unit, target.day, target.hour);
    const found: BucketItem[] = [];

    for (const s of scope.stores) {
      const { rial, saleTime, sold } = this.counted(s.store, s.tz, s.range, scope.currency);
      const { rows } = await this.db.execute<Record<string, unknown>>(sql`
        select to_char(${saleTime} at time zone ${s.tz}, 'YYYY-MM-DD') as day,
          extract(hour from ${saleTime} at time zone ${s.tz})::int as hour,
          i.product_id as product, i.variation_id as variation,
          (array_agg(i.name order by ${saleTime} desc))[1] as name,
          (array_agg(i.product_name order by ${saleTime} desc) filter (where i.product_name <> ''))[1] as product_name,
          (array_agg(i.attributes order by ${saleTime} desc))[1] as attributes,
          sum(i.quantity) as quantity, sum(i.total * ${rial}) as amount,
          count(distinct o.order_id) as orders
        from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
        where ${sold}
        group by 1, 2, i.product_id, i.variation_id, case when i.product_id = 0 then i.name end`);
      for (const row of rows) {
        const day = dayNumber(row.day as string);
        if (bucketOf(unit, day, Number(row.hour)) !== key) continue;
        const productId = String(row.product ?? 0);
        const variationId = String(row.variation ?? 0);
        const name = String(row.name ?? '');
        const storedParent = String(row.product_name ?? '');
        const parent = storedParent || (Number(variationId) ? name.replace(/ - [^-]*$/, '') : name) || 'محصول نامشخص';
        found.push({
          store: s.store.id, storeName: s.store.name ?? '', product: parent,
          variation: Number(variationId) ? name : '',
          productId, variationId,
          attributes: (row.attributes as { name: string; value: string }[] | null) ?? [],
          quantity: Number(row.quantity), orders: Number(row.orders),
          amount: Math.round((Number(row.amount) / scope.factor) * 100) / 100,
        });
      }
    }
    return found.sort((a, b) => b.quantity - a.quantity || a.product.localeCompare(b.product, 'fa'));
  }

  /**
   * Individual purchased lines behind one chart point. Unlike `bucketItems`,
   * rows are never combined across orders, so each row keeps its own customer and time.
   */
  async bucketOrders(
    input: ReportStore | ReportStore[], query: ReportQuery, clock: Date, unitOfAll: 'IRT' | 'IRR' | undefined,
    index: number, includeCustomer = false,
  ): Promise<BucketOrder[]> {
    const scope = await this.scope(Array.isArray(input) ? input : [input], query, clock, unitOfAll);
    const first = scope.stores[0]!;
    const unit = query.unit ?? autoUnit(first.range);
    const target = buckets(unit, first.range)[index];
    if (!target) return [];
    const key = bucketOf(unit, target.day, target.hour);
    const found: BucketOrder[] = [];

    for (const s of scope.stores) {
      const { saleTime, sold } = this.counted(s.store, s.tz, s.range, scope.currency);
      // Do not even read customer names when this viewer may not look them up.
      const customer = includeCustomer && s.store.piiEnabled === true ? sql`o.customer->>'name'` : sql`null`;
      const { rows } = await this.db.execute<Record<string, unknown>>(sql`
        select ${saleTime} as at, i.name, i.product_name,
          to_char(${saleTime} at time zone ${s.tz}, 'YYYY-MM-DD') as day,
          extract(hour from ${saleTime} at time zone ${s.tz})::int as hour,
          ${customer} as customer_name
        from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
        where ${sold}
        order by ${saleTime} desc, i.item_id`);
      for (const row of rows) {
        const day = dayNumber(row.day as string);
        if (bucketOf(unit, day, Number(row.hour)) !== key) continue;
        // Keep the name recorded on the order line, not a possibly renamed
        // catalog title. For a variation this already includes its options.
        const product = String(row.name ?? '') || String(row.product_name ?? '') || 'محصول نامشخص';
        found.push({
          store: s.store.id,
          product,
          customerName: row.customer_name == null ? null : String(row.customer_name),
          at: new Date(row.at as string).toISOString(),
          timeZone: zone(s.store.timezone).name,
        });
      }
    }
    return found.sort((a, b) => b.at.localeCompare(a.at) || a.product.localeCompare(b.product, 'fa') || a.store.localeCompare(b.store));
  }

  /** Recent sales for the TV display, newest first. The caller has already
   * checked lookup; product and amount fields have their own narrower gates. */
  async recentOrders(
    input: ReportStore | ReportStore[], clock: Date, options: DisplayOptions,
  ): Promise<DisplayOrder[]> {
    // Order numbers and ids are lookup data too, not merely customer PII.
    if (!options.people) return [];
    const stores = Array.isArray(input) ? input : [input];
    const limit = Math.max(1, Math.min(50, options.limit ?? 12));
    const since = new Date(clock.getTime() - 24 * 60 * 60 * 1000);
    const found: DisplayOrder[] = [];

    for (const store of stores) {
      const { orders, saleTime } = this.saleParts(store);
      // Do not read or return fields that this viewer is not allowed to see.
      const customer = options.people && store.piiEnabled === true ? sql`o.customer->>'name'` : sql`null`;
      const total = options.amounts ? sql`o.total` : sql`null`;
      const item = options.catalog ? sql`i.name` : sql`null`;
      const parent = options.catalog ? sql`i.product_name` : sql`null`;
      const itemJoin = options.catalog
        ? sql`left join order_items i on i.store_id = ${store.id} and i.order_id = r.order_id`
        : sql``;
      const itemOrder = options.catalog ? sql`, i.item_id` : sql``;
      const { rows } = await this.db.execute<Record<string, unknown>>(sql`
        with recent as (
          select o.order_id, o.number, o.status, o.currency, ${total} as total,
            ${saleTime} as at, ${customer} as customer_name
          from orders o
          where ${orders} and ${saleTime} >= ${since.toISOString()} and ${saleTime} <= ${clock.toISOString()}
          order by ${saleTime} desc, o.order_id desc
          limit ${limit}
        )
        select r.order_id, r.number, r.status, r.currency, r.total, r.at, r.customer_name,
          ${item} as item_name, ${parent} as parent_name
        from recent r
        ${itemJoin}
        order by r.at desc, r.order_id desc ${itemOrder}`);

      const byId = new Map<number, DisplayOrder>();
      for (const row of rows) {
        const id = Number(row.order_id);
        let order = byId.get(id);
        if (!order) {
          order = {
            key: `${store.id}:${id}`,
            store: store.id,
            storeName: store.name ?? '',
            number: String(row.number),
            status: String(row.status),
            at: new Date(row.at as string).toISOString(),
            timeZone: zone(store.timezone).name,
            customerName: row.customer_name == null ? null : String(row.customer_name),
            products: [],
            currency: String(row.currency),
            ...(options.amounts ? { amount: Number(row.total) } : {}),
          };
          byId.set(id, order);
          found.push(order);
        }
        if (options.catalog) {
          const name = String(row.item_name ?? '') || String(row.parent_name ?? '');
          if (name && !order.products.includes(name)) order.products.push(name);
        }
      }
    }
    return found.sort((a, b) => b.at.localeCompare(a.at) || a.store.localeCompare(b.store) || a.key.localeCompare(b.key)).slice(0, limit);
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
