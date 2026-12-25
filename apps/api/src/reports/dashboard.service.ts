import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { matching, normalize } from './breakdown.service.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';

export const CHANGE_METRICS = ['netSales', 'total', 'orders', 'averageOrder', 'items', 'discount', 'refunds', 'tax', 'shipping'] as const;
export type ChangeMetric = (typeof CHANGE_METRICS)[number];
export type ChangeKind = 'store' | 'gateway' | 'product' | 'coupon';

export interface ChangeOrder {
  store: string;
  id: string;
  entry: string;
  number: string;
  status: string;
  at: string;
  period: 'current' | 'previous';
  kind: 'sale' | 'refund';
  money?: { amount: number; currency: string };
  ref: { kind: 'order'; store: string; id: string };
}

export interface ChangeDriver {
  key: string;
  kind: ChangeKind;
  name: string;
  store?: string;
  storeName?: string;
  current: number;
  previous: number;
  delta: number;
  ref?: { kind: 'gateway' | 'product' | 'coupon'; store: string; id: string };
  orders?: ChangeOrder[];
}

export interface DashboardSight {
  catalog: boolean;
  lookup: boolean;
  amounts: boolean;
}

interface ItemLine {
  product: number;
  variation: number;
  name: string;
  parent: string;
  total: number;
  quantity: number;
  /** A search card exists only for a line backed by an order item. */
  searchId?: string;
}

/** One sale or one refund, in the report's base currency. */
interface Entry {
  store: string;
  id: string;
  entryId: string;
  number: string;
  status: string;
  method: string;
  at: string;
  period: 'current' | 'previous';
  kind: 'sale' | 'refund';
  total: number;
  tax: number;
  shipping: number;
  discount: number;
  /** Gross item sales and pieces on a sale; net refund and refunded pieces on a refund. */
  sales: number;
  pieces: number;
  refundNet: number;
  refundPieces: number;
  coupons: { code: string; discount: number }[];
  items: ItemLine[];
}

interface Accumulator extends ChangeDriver {
  currentSales: number;
  previousSales: number;
  currentOrders: number;
  previousOrders: number;
  entries: Entry[];
  seen: Set<string>;
  methods: Set<string>;
  productId?: string;
  couponCode?: string;
}

const COUNT_METRICS: ChangeMetric[] = ['orders', 'items'];
const EPSILON = 0.000001;
const round = (value: number) => {
  const result = Math.round(value * 100) / 100;
  return Object.is(result, -0) ? 0 : result;
};
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const objects = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value as Record<string, unknown>[] : [];
const text = (value: unknown) => String(value ?? '');
const numeric = (value: unknown) => Number(value ?? 0);

/** Run independent database batches with a fixed ceiling on concurrent work. */
async function mapLimited<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      output[index] = await work(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return output;
}

/** The conversion already enforced by ReportService.counted's currency predicate. */
function rate(currency: string, reportCurrency: string) {
  if (reportCurrency === 'IR') return currency === 'IRT' ? 10 : currency === 'IRR' ? 1 : 0;
  return currency === reportCurrency ? 1 : 0;
}

function item(raw: Record<string, unknown>, rateToReport: number): ItemLine {
  const product = numeric(raw.product ?? raw.productId ?? raw.product_id);
  const variation = numeric(raw.variation ?? raw.variationId ?? raw.variation_id);
  const name = text(raw.name);
  const parent = text(raw.parent ?? raw.productName ?? raw.product_name) || name;
  return {
    product, variation, name, parent,
    total: numeric(raw.total) * rateToReport,
    quantity: numeric(raw.quantity),
    searchId: product > 0 ? String(product) : `n:${parent || name}`,
  };
}

function productOf(line: ItemLine) {
  const id = line.product > 0 ? String(line.product) : `n:${line.parent || line.name}`;
  return { id, name: line.parent || line.name, searchId: line.searchId };
}

/** A sale's own lines, or the refund lines with their best available product names. */
function saleEntry(row: Record<string, unknown>, store: string, period: 'current' | 'previous', conversion: number): Entry {
  const items = objects(row.items).map((line) => item(line, conversion));
  const coupons = objects(row.coupons).map((coupon) => ({ code: text(coupon.code).toLowerCase(), discount: numeric(coupon.discount) * conversion }));
  return {
    store, id: text(row.id), entryId: text(row.id), number: text(row.number), status: text(row.status),
    method: text(row.method), at: iso(row.at), period, kind: 'sale',
    total: numeric(row.total) * conversion, tax: numeric(row.tax) * conversion,
    shipping: numeric(row.shipping) * conversion, discount: numeric(row.discount) * conversion,
    sales: items.reduce((sum, line) => sum + line.total, 0),
    pieces: items.reduce((sum, line) => sum + line.quantity, 0),
    refundNet: 0, refundPieces: 0, coupons, items,
  };
}

function refundEntry(row: Record<string, unknown>, store: string, period: 'current' | 'previous', conversion: number): Entry {
  const orderItems = objects(row.orderItems).map((line) => item(line, conversion));
  const items = objects(row.refundItems).map((raw) => {
    const product = numeric(raw.productId ?? raw.product);
    const variation = numeric(raw.variationId ?? raw.variation);
    const exact = orderItems.find((line) => line.product === product && line.variation === variation);
    const fallback = orderItems.find((line) => line.product === product);
    const found = exact ?? fallback;
    return {
      product, variation,
      name: found?.name || text(raw.name) || 'محصول حذف‌شده',
      parent: found?.parent || found?.name || text(raw.name) || 'محصول حذف‌شده',
      total: numeric(raw.total) * conversion,
      quantity: numeric(raw.quantity),
      searchId: found ? (product > 0 ? String(product) : `n:${found.parent || found.name}`) : undefined,
    };
  });
  const total = numeric(row.total) * conversion;
  const tax = numeric(row.tax) * conversion;
  const shipping = numeric(row.shipping) * conversion;
  return {
    store, id: text(row.order), entryId: text(row.id), number: text(row.number), status: text(row.status),
    method: text(row.method), at: iso(row.at), period, kind: 'refund',
    total, tax, shipping, discount: 0, sales: 0, pieces: 0,
    refundNet: total - tax - shipping,
    refundPieces: items.reduce((sum, line) => sum + line.quantity, 0),
    coupons: [], items,
  };
}

/**
 * Explanations for a dashboard comparison. Store totals always come from the
 * same entries as the report; optional drivers are only built for sections the
 * viewer may inspect. No customer names, phones, or addresses are read here.
 */
@Injectable()
export class DashboardService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ReportService) private readonly reports: ReportService,
  ) {}

  async changes(
    list: ReportStore[], query: ReportQuery, requested: ChangeMetric, clock: Date,
    unitOfAll: 'IRT' | 'IRR' | undefined, sight: DashboardSight,
  ) {
    // A counts-only viewer gets the count comparison even when the selected
    // indicator is a money indicator. No monetary driver is constructed.
    const metric: ChangeMetric = !sight.amounts && !COUNT_METRICS.includes(requested) ? 'orders' : requested;
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const report = this.reports.describe(scope);
    const entries = await this.entries(scope.stores, scope.currency);
    const dimension = metric === 'netSales' || metric === 'items' ? 'product'
      : metric === 'discount' ? 'coupon'
        : ['total', 'orders', 'averageOrder', 'refunds', 'tax', 'shipping'].includes(metric) ? 'gateway'
          : undefined;
    const drivers = new Map<string, Accumulator>();

    const accumulator = (key: string, kind: ChangeKind, name: string, store?: ReportStore): Accumulator => {
      const found = drivers.get(key);
      if (found) return found;
      const made: Accumulator = {
        key, kind, name, store: store?.id, storeName: store?.name,
        current: 0, previous: 0, delta: 0, currentSales: 0, previousSales: 0,
        currentOrders: 0, previousOrders: 0, entries: [], seen: new Set(), methods: new Set(),
      };
      drivers.set(key, made);
      return made;
    };
    const relevant = (entry: Entry) => metric === 'orders' || metric === 'averageOrder' || metric === 'discount'
      ? entry.kind === 'sale'
      : metric === 'refunds' ? entry.kind === 'refund' : true;
    const entryOrder = (a: Entry, b: Entry) => Number(a.period !== 'current') - Number(b.period !== 'current')
      || b.at.localeCompare(a.at);
    const remember = (driver: Accumulator, entry: Entry) => {
      // Keep duplicate suppression global, but retain only the six entries that
      // can appear in drill-down. This is equivalent to sorting all entries later.
      const seen = `${entry.kind}:${entry.entryId}:${entry.period}`;
      if (driver.seen.has(seen)) return;
      driver.seen.add(seen);
      driver.entries.push(entry);
      if (driver.entries.length > 6) {
        driver.entries.sort(entryOrder);
        driver.entries.length = 6;
      }
    };
    const add = (driver: Accumulator, entry: Entry, value: number) => {
      if (!relevant(entry)) return;
      if (metric === 'averageOrder') {
        if (entry.kind === 'sale') {
          if (entry.period === 'current') {
            driver.currentSales += entry.sales;
            driver.currentOrders++;
          } else {
            driver.previousSales += entry.sales;
            driver.previousOrders++;
          }
        }
      } else if (entry.period === 'current') driver.current += value;
      else driver.previous += value;
      remember(driver, entry);
    };
    const whole = (entry: Entry) => {
      if (metric === 'netSales') return entry.kind === 'sale' ? entry.sales : -entry.refundNet;
      if (metric === 'items') return entry.kind === 'sale' ? entry.pieces : -entry.refundPieces;
      if (metric === 'total') return entry.kind === 'sale' ? entry.total : -entry.total;
      if (metric === 'orders') return entry.kind === 'sale' ? 1 : 0;
      if (metric === 'discount') return entry.kind === 'sale' ? entry.discount : 0;
      if (metric === 'refunds') return entry.kind === 'refund' ? entry.total : 0;
      if (metric === 'tax') return entry.kind === 'sale' ? entry.tax : -entry.tax;
      if (metric === 'shipping') return entry.kind === 'sale' ? entry.shipping : -entry.shipping;
      return 0; // averageOrder is accumulated from sales and order counts
    };
    const productDriver = (entry: Entry, line: ItemLine) => {
      const product = productOf(line);
      const driver = accumulator(`${entry.store}:product:${product.id}`, 'product', product.name,
        list.find((store) => store.id === entry.store));
      if (product.searchId) driver.productId = product.searchId;
      return driver;
    };
    const gatewayDriver = (entry: Entry) => {
      const name = normalize(entry.method) || 'نامشخص';
      const driver = accumulator(`${entry.store}:gateway:${matching(name)}`, 'gateway', name,
        list.find((store) => store.id === entry.store));
      driver.methods.add(entry.method);
      return driver;
    };
    const couponDriver = (entry: Entry, code: string) => {
      const driver = accumulator(`${entry.store}:coupon:${code}`, 'coupon', code,
        list.find((store) => store.id === entry.store));
      driver.couponCode = code;
      return driver;
    };
    const otherCoupon = (entry: Entry) => accumulator(
      `${entry.store}:coupon-unallocated`, 'coupon', 'تخفیف‌های ثبت‌شده بدون کوپن', list.find((store) => store.id === entry.store),
    );
    const otherProduct = (entry: Entry) => accumulator(
      `${entry.store}:product-unallocated`, 'product', 'مرجوعی بدون اقلام', list.find((store) => store.id === entry.store),
    );

    for (const store of list) {
      const own = entries.filter((entry) => entry.store === store.id);
      const storeDriver = accumulator(`store:${store.id}`, 'store', store.name || store.id, store);
      for (const entry of own) {
        add(storeDriver, entry, whole(entry));
        if (!sight.catalog || !dimension) continue;
        if (dimension === 'gateway') {
          add(gatewayDriver(entry), entry, whole(entry));
        } else if (dimension === 'product') {
          for (const line of entry.items) {
            const value = metric === 'netSales'
              ? entry.kind === 'sale' ? line.total : -line.total
              : entry.kind === 'sale' ? line.quantity : -line.quantity;
            add(productDriver(entry, line), entry, value);
          }
          // A bare refund reduces net sales but has no product to attach to.
          if (metric === 'netSales' && entry.kind === 'refund') {
            const attributed = entry.items.reduce((sum, line) => sum + line.total, 0);
            const remainder = entry.refundNet - attributed;
            if (Math.abs(remainder) > EPSILON) add(otherProduct(entry), entry, -remainder);
          }
        } else if (dimension === 'coupon') {
          let allocated = 0;
          for (const coupon of entry.coupons) {
            if (!coupon.code) continue;
            allocated += coupon.discount;
            add(couponDriver(entry, coupon.code), entry, coupon.discount);
          }
          const remainder = entry.discount - allocated;
          if (Math.abs(remainder) > EPSILON) add(otherCoupon(entry), entry, remainder);
        }
      }
    }

    const factor = COUNT_METRICS.includes(metric) ? 1 : scope.factor;
    const output = [...drivers.values()].map((driver) => {
      const rawCurrent = metric === 'averageOrder'
        ? driver.currentOrders ? driver.currentSales / driver.currentOrders : 0
        : driver.current;
      const rawPrevious = metric === 'averageOrder'
        ? driver.previousOrders ? driver.previousSales / driver.previousOrders : 0
        : driver.previous;
      const current = round(rawCurrent / factor);
      const previous = round(rawPrevious / factor);
      const delta = round((rawCurrent - rawPrevious) / factor);
      let ref: ChangeDriver['ref'];
      if (sight.catalog && driver.kind === 'product' && driver.productId) {
        ref = { kind: 'product', store: driver.store!, id: driver.productId };
      } else if (sight.catalog && driver.kind === 'coupon' && driver.couponCode) {
        ref = { kind: 'coupon', store: driver.store!, id: driver.couponCode };
      } else if (sight.catalog && driver.kind === 'gateway' && driver.methods.size === 1) {
        const method = [...driver.methods][0];
        if (method) ref = { kind: 'gateway', store: driver.store!, id: method };
      }
      const orders = sight.lookup ? [...driver.entries]
        .sort(entryOrder)
        .slice(0, 6)
        .map((entry): ChangeOrder => ({
          store: entry.store, id: entry.id, entry: entry.entryId, number: entry.number, status: entry.status,
          at: entry.at, period: entry.period, kind: entry.kind,
          ...(sight.amounts ? { money: { amount: round(entry.total / scope.factor), currency: report.shownCurrency } } : {}),
          ref: { kind: 'order' as const, store: entry.store, id: entry.id },
        })) : undefined;
      return {
        key: driver.key, kind: driver.kind, name: driver.name, store: driver.store, storeName: driver.storeName,
        current, previous, delta, ...(ref ? { ref } : {}), ...(orders?.length ? { orders } : {}),
      };
    });
    output.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.name.localeCompare(b.name, 'fa'));
    return {
      metric, currency: report.currency, shownCurrency: report.shownCurrency,
      period: report.period, comparedPeriod: report.comparedPeriod,
      drivers: output.filter((driver) => Math.abs(driver.delta) > EPSILON).slice(0, 8),
    };
  }

  /** Sales and refunds in both compared ranges, with their lines for attribution. */
  private async entries(stores: Awaited<ReturnType<ReportService['scope']>>['stores'], currency: string): Promise<Entry[]> {
    const requests = stores.flatMap((s) => (['current', 'previous'] as const).map((period) => ({ s, period })));
    // Four range batches means at most eight queries in flight (sales and
    // refunds for each batch). Keep the ceiling bounded for many stores.
    const batches = await mapLimited(requests, 4, async ({ s, period }) => {
      const store = s.store;
      const range = period === 'current' ? s.range : s.earlier;
      const { sold, refunded } = this.reports.counted(store, s.tz, range, currency);
      const [sales, refunds] = await Promise.all([
        this.db.execute<Record<string, unknown>>(sql`
          select o.order_id::text as id, o.number, o.status, o.payment_method as method,
            coalesce(o.paid_at, o.created_at) as at, o.currency, o.total, o.total_tax as tax,
            o.shipping_total as shipping, o.discount_total as discount, o.coupons,
            coalesce((select jsonb_agg(jsonb_build_object(
              'product', i.product_id, 'variation', i.variation_id, 'name', i.name,
              'parent', i.product_name, 'total', i.total, 'quantity', i.quantity))
              from order_items i where i.store_id = o.store_id and i.order_id = o.order_id), '[]'::jsonb) as items
          from orders o where ${sold}`),
        this.db.execute<Record<string, unknown>>(sql`
          select r.refund_id::text as id, r.order_id::text as "order", r.created_at as at,
            r.total, r.tax, r.shipping, r.items as "refundItems", o.currency,
            o.number, o.status, o.payment_method as method,
            coalesce((select jsonb_agg(jsonb_build_object(
              'product', i.product_id, 'variation', i.variation_id, 'name', i.name,
              'parent', i.product_name, 'total', i.total, 'quantity', i.quantity))
              from order_items i where i.store_id = o.store_id and i.order_id = o.order_id), '[]'::jsonb) as "orderItems"
          from refunds r join orders o on o.store_id = r.store_id and o.order_id = r.order_id
          where ${refunded}`),
      ]);
      const found: Entry[] = [];
      for (const row of sales.rows) {
        const conversion = rate(text(row.currency), currency);
        if (conversion) found.push(saleEntry(row, store.id, period, conversion));
      }
      for (const row of refunds.rows) {
        const conversion = rate(text(row.currency), currency);
        if (conversion) found.push(refundEntry(row, store.id, period, conversion));
      }
      return found;
    });
    // mapLimited retains request order: store, current/previous, then next store.
    return batches.flat();
  }
}
