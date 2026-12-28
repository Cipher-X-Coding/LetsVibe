import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { isoDay } from './jalali.js';
import type { Range } from './periods.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';

export const DIMENSIONS = ['product', 'attribute', 'category', 'province', 'city', 'payment', 'shipping', 'coupon'] as const;
export type Dimension = (typeof DIMENSIONS)[number];

interface Figures {
  /** Net product sales; money received for payment and shipping methods; discount for coupons. */
  amount: number;
  /** Items for products and categories, otherwise orders. */
  quantity: number;
  /** Payment gateways only: pieces of goods, refunded ones taken off. */
  items: number;
  /** Coupons only: product sales of the orders that used the coupon. */
  sales: number;
}
export interface CatalogRef { kind: 'product' | 'variation'; store: string; id: string }

interface Row extends Figures {
  key: string; parent?: { key: string; name: string }; name: string; seen: number;
  ref?: CatalogRef; parentRef?: CatalogRef;
  /** Products only: pieces per gateway group; the empty key holds gateways in no group. */
  groups?: Record<string, number>;
  /** Products only: the same pieces and their sales, by group and then by gateway. */
  via?: Via;
}
type Via = Record<string, Record<string, { name: string; quantity: number; amount: number }>>;
function addVia(a: Via = {}, b: Via = {}) {
  const sum: Via = { ...a };
  for (const [group, gateways] of Object.entries(b)) {
    const into = (sum[group] = { ...sum[group] });
    for (const [key, g] of Object.entries(gateways)) {
      const found = into[key];
      into[key] = { name: g.name, quantity: (found?.quantity ?? 0) + g.quantity, amount: (found?.amount ?? 0) + g.amount };
    }
  }
  return sum;
}
function add(a: Record<string, number> = {}, b: Record<string, number> = {}) {
  const sum = { ...a };
  for (const [key, value] of Object.entries(b)) sum[key] = (sum[key] ?? 0) + value;
  return sum;
}

/** Persian keyboards and Arabic ones type the same city differently. */
export const normalize = (text: string) => text.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
/** Rows are matched with and without the half-space, but shown as written. */
export const matching = (name: string) => name.replace(/[\s\u200c]+/g, ' ');
/** The group a store's owner put a gateway in, matched as gateway rows are. */
export function gatewayGroups(store?: ReportStore) {
  const groups = new Map((store?.paymentGroups ?? [])
    .flatMap((g) => g.gateways.map((gateway) => [matching(gateway), g.name] as const)));
  return (method: string) => groups.get(matching(normalize(method) || 'نامشخص'));
}
/** The percent a store's gateway keeps, fee and tax together, matched the same way; 0 when the owner gave none. */
export function gatewayFees(store?: ReportStore) {
  const fees = new Map((store?.gatewayFees ?? []).map((f) => [matching(f.gateway), f]));
  return (method: string, day?: string) => {
    const terms = fees.get(matching(normalize(method) || 'نامشخص'));
    return terms ? feeAt(terms, day) : 0;
  };
}
/** The percent kept of a sale made on `day`; without a day, of a sale made now. */
export function feeAt(terms: NonNullable<ReportStore['gatewayFees']>[number], day?: string) {
  // The earliest change still ahead of the sale says what held then.
  const then = day === undefined ? undefined
    : (terms.earlier ?? []).filter((e) => day < e.before).sort((a, b) => a.before.localeCompare(b.before))[0];
  return (then ?? terms).percent + ((then ?? terms).tax ?? 0);
}
const variationParent = (name: string) => name.replace(/ - [^-]*$/, '');

interface PaymentRow {
  key: string; quantity: number; previousQuantity: number; items?: number;
  amount?: number; previousAmount?: number; share?: number;
}

/**
 * The payment breakdown as one figure per gateway group, with every ungrouped gateway together at the end.
 * A redacted row has no money, and then neither has the summary.
 */
export function groupTotals(rows: (PaymentRow & { name: string })[]) {
  const totals = new Map<string, PaymentRow & { name: string }>();
  for (const row of rows) {
    const grouped = row.key.startsWith('group:');
    const key = grouped ? row.key : '';
    const found = totals.get(key);
    if (!found) totals.set(key, { ...row, key, name: grouped ? row.name : 'بدون دسته' });
    else {
      for (const field of ['quantity', 'previousQuantity', 'items', 'amount', 'previousAmount', 'share'] as const) {
        if (row[field] !== undefined) found[field] = Math.round((found[field]! + row[field]) * 100) / 100;
      }
    }
  }
  return [...totals.values()].sort((a, b) => Number(!a.key) - Number(!b.key))
    .map(({ key, name, quantity, previousQuantity, items, amount, previousAmount, share }) =>
      ({ key, name, quantity, previousQuantity, items: items!, amount, previousAmount, share }));
}

@Injectable()
export class BreakdownService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(ReportService) private readonly reports: ReportService) {}

  async breakdown(list: ReportStore[], by: Dimension, query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR') {
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const several = list.length > 1;
    // The owner's gateway groups of the reported stores; groups of the same name are one column.
    const columns = [...new Map((by === 'product' ? list : []).flatMap((s) => s.paymentGroups ?? [])
      .map((g) => [matching(g.name), g.name] as const))];
    const collect = async (pick: 'range' | 'earlier') => {
      const rows: Row[] = [];
      let unallocated = 0;
      let base = 0;
      for (const s of scope.stores) {
        const result = await this.rows(s.store, s.tz, s[pick], scope.currency, by, several);
        rows.push(...result.rows);
        unallocated += result.unallocated;
        base += result.base;
      }
      return { rows, unallocated, base };
    };
    const [current, before] = [await collect('range'), await collect('earlier')];

    const merge = (rows: Row[]) => {
      const map = new Map<string, Row>();
      for (const row of rows) {
        const found = map.get(row.key);
        if (!found) map.set(row.key, { ...row });
        else {
          found.amount += row.amount;
          found.quantity += row.quantity;
          found.items += row.items;
          found.groups = add(found.groups, row.groups);
          found.via = addVia(found.via, row.via);
          found.sales += row.sales;
          // The latest sale carries the current name.
          if (row.seen > found.seen) Object.assign(found, { name: row.name, parent: row.parent, seen: row.seen, ref: row.ref, parentRef: row.parentRef });
        }
      }
      return map;
    };
    const now = merge(current.rows);
    const then = merge(before.rows);
    for (const [key, row] of then) if (!now.has(key)) now.set(key, { ...row, amount: 0, quantity: 0, items: 0, sales: 0, groups: {}, via: {} });

    const money = (v: number) => Math.round((v / scope.factor) * 100) / 100;
    // Categories overlap, so their share is taken of all product sales rather than of their own sum.
    const whole = by === 'category' ? current.base : [...now.values()].reduce((s, r) => s + r.amount, 0);
    // Pieces in no group get their own column, only when there are any.
    const ungrouped = columns.length > 0 && [...now.values()].some((r) => r.groups?.['']);
    if (ungrouped) columns.push(['', 'بدون دسته']);
    const output = (row: Row & { previous: number; previousQuantity: number }) => ({
      groups: columns.length ? columns.map(([key]) => row.groups?.[key] ?? 0) : undefined,
      /** For each of `groups`, how it splits between that group's gateways. */
      gateways: columns.length ? columns.map(([key]) => Object.values(row.via?.[key] ?? {})
        .filter((g) => g.quantity || g.amount)
        .sort((a, b) => b.quantity - a.quantity || b.amount - a.amount)
        .map((g) => ({ name: g.name, quantity: g.quantity, amount: money(g.amount) }))) : undefined,
      key: row.key, name: row.name, ref: row.ref, amount: money(row.amount), quantity: row.quantity, previousAmount: money(row.previous), previousQuantity: row.previousQuantity,
      share: whole > 0 ? Math.round((row.amount / whole) * 1000) / 10 : 0,
      items: by === 'payment' ? row.items : undefined,
      sales: by === 'coupon' ? money(row.sales) : undefined,
    });
    const all = [...now.values()].map((r) => ({
      ...r, previous: then.get(r.key)?.amount ?? 0, previousQuantity: then.get(r.key)?.quantity ?? 0,
    }));
    const byAmount = (a: { amount: number }, b: { amount: number }) => b.amount - a.amount;

    let rows: (ReturnType<typeof output> & { children?: ReturnType<typeof output>[] })[];
    // Variations are listed under their product, grouped gateways under their group, and values under their attribute.
    if (by === 'product' || by === 'payment' || by === 'attribute') {
      const parents = new Map<string, typeof all>();
      for (const row of all) {
        const key = row.parent?.key ?? row.key;
        parents.set(key, [...(parents.get(key) ?? []), row]);
      }
      rows = [...parents].map(([key, children]) => {
        const latest = children.reduce((a, b) => (b.seen > a.seen ? b : a));
        const total = children.reduce((t, c) => ({
          ...t, amount: t.amount + c.amount, quantity: t.quantity + c.quantity, previous: t.previous + c.previous,
          previousQuantity: t.previousQuantity + c.previousQuantity, items: t.items + c.items,
          groups: add(t.groups, c.groups), via: addVia(t.via, c.via),
        }), {
          ...latest, key, name: latest.parent?.name ?? latest.name, ref: latest.parentRef ?? latest.ref,
          amount: 0, quantity: 0, items: 0, previous: 0, previousQuantity: 0, groups: {}, via: {},
        });
        const nested = children.length > 1 || children[0]!.key !== key;
        const sorted = nested ? children.sort(byAmount).map((child) => (by !== 'attribute' ? output(child)
          // A value's share is of its own attribute: an item with a colour and a size is counted under both.
          : { ...output(child), share: total.amount > 0 ? Math.round((child.amount / total.amount) * 1000) / 10 : 0 })) : undefined;
        return { ...output(total), ...(by === 'attribute' ? { share: 100 } : {}), children: sorted };
      });
    } else {
      rows = all.map(output);
    }

    const { range, earlier } = scope.stores[0]!;
    const describe = (r: Range) => ({ from: isoDay(r.from.day), to: isoDay(r.to.second > 0 ? r.to.day : r.to.day - 1) });
    return {
      by,
      currency: scope.currency,
      shownCurrency: scope.shown,
      currencies: scope.currencies,
      period: describe(range),
      comparedPeriod: describe(earlier),
      /** Names of the pieces in each row's `groups`. */
      groups: columns.map(([, name]) => name),
      rows: rows.sort(byAmount),
      /** Refunds entered as a bare amount cannot be attributed to a product or category. */
      unallocatedRefunds: money(current.unallocated),
    };
  }

  private async query(statement: SQL) {
    return (await this.db.execute<Record<string, string | number | null>>(statement)).rows;
  }

  private async rows(store: ReportStore, tz: SQL, range: Range, currency: string, by: Dimension, several: boolean) {
    const { rial, saleTime, sold, refunded } = this.reports.counted(store, tz, range, currency);
    const seen = sql`extract(epoch from max(${saleTime}))`;
    const rows: Row[] = [];
    let unallocated = 0;
    let base = 0;
    const push = (r: Partial<Row> & { key: string; name: string }) =>
      rows.push({ amount: 0, quantity: 0, items: 0, sales: 0, seen: 0, ...r });
    // Products belong to one store; the same id in another store is another product.
    const prefix = several ? `${store.id}:` : '';
    const suffix = several ? ` — ${store.name}` : '';

    if (by === 'product' || by === 'category') {
      const [items, returns, totals] = await Promise.all([
        this.query(by === 'product'
          ? sql`select i.product_id as product, i.variation_id as variation, i.name, max(i.product_name) as parent,
              o.payment_method as method,
              sum(i.total * ${rial}) as amount, sum(i.quantity) as quantity, ${seen} as seen
              from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
              where ${sold} group by i.product_id, i.variation_id, i.name, o.payment_method`
          : sql`select c->>'id' as id, c->>'name' as name, sum(i.total * ${rial}) as amount, sum(i.quantity) as quantity, ${seen} as seen
              from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
              left join lateral jsonb_array_elements(i.categories) c on true
              where ${sold} group by 1, 2`),
        // Refunded lines, matched to the sold line of the same order for its names and categories.
        this.query(sql`select i.product_id as product, i.variation_id as variation, i.name, i.product_name as parent,
            i.categories, o.payment_method as method, x.total * ${rial} as amount, x.quantity
          from refunds r join orders o on o.store_id = r.store_id and o.order_id = r.order_id
          cross join lateral (select (e->>'productId')::bigint as product, (e->>'variationId')::bigint as variation,
            sum((e->>'total')::numeric) as total, sum((e->>'quantity')::numeric) as quantity
            from jsonb_array_elements(r.items) e group by 1, 2) x
          left join lateral (select * from order_items i where i.store_id = r.store_id and i.order_id = r.order_id
            and i.product_id = x.product and i.variation_id = x.variation limit 1) i on true
          where ${refunded}`),
        this.query(sql`select
          (select coalesce(sum(i.total * ${rial}), 0) from orders o
            join order_items i on i.store_id = o.store_id and i.order_id = o.order_id where ${sold}) as sales,
          (select coalesce(sum((r.total - r.tax - r.shipping) * ${rial}), 0) from refunds r
            join orders o on o.store_id = r.store_id and o.order_id = r.order_id where ${refunded}) as refunds`),
      ]);
      const product = (i: Record<string, unknown>) => {
        const productId = Number(i.product ?? 0);
        const variationId = Number(i.variation ?? 0);
        const name = String(i.name ?? 'محصول نامشخص');
        const parentName = String(i.parent || (variationId ? variationParent(name) : name));
        // Deleted products lose their id, so their name is all that identifies them.
        const parentKey = prefix + (productId || `name:${name}`);
        const productRef: CatalogRef = {
          kind: 'product', store: store.id, id: productId ? String(productId) : `n:${parentName}`,
        };
        const ref: CatalogRef = variationId
          ? { kind: 'variation', store: store.id, id: `${productId}:${variationId}` }
          : productRef;
        return {
          key: variationId ? `${parentKey}/${variationId}` : parentKey,
          name: name + suffix,
          parent: { key: parentKey, name: parentName + suffix },
          ref, parentRef: productRef,
        };
      };
      const groupOf = gatewayGroups(store);
      const pieces = (method: unknown, quantity: number, amount: number) => {
        if (by !== 'product') return {};
        const group = matching(groupOf(String(method)) ?? '');
        const name = normalize(String(method)) || 'نامشخص';
        return { groups: { [group]: quantity }, via: { [group]: { [matching(name)]: { name, quantity, amount } } } };
      };
      const category = (c: { id?: unknown; name?: unknown } | undefined) => {
        const name = c?.name ? normalize(String(c.name)) : 'بدون دسته';
        return { key: matching(name), name };
      };
      for (const i of items) {
        const figures = { amount: Number(i.amount), quantity: Number(i.quantity), seen: Number(i.seen) };
        push({ ...(by === 'product' ? product(i) : category(i)), ...figures, ...pieces(i.method, figures.quantity, figures.amount) });
      }
      let attributed = 0;
      for (const i of returns) {
        const figures = { amount: -Number(i.amount), quantity: -Number(i.quantity) };
        attributed += Number(i.amount);
        if (by === 'product') push({ ...product(i), ...figures, ...pieces(i.method, figures.quantity, figures.amount) });
        else {
          const categories = (i.categories as { id: number; name: string }[] | null) ?? [];
          for (const c of categories.length ? categories : [undefined]) push({ ...category(c), ...figures });
        }
      }
      unallocated = Number(totals[0]!.refunds) - attributed;
      base = Number(totals[0]!.sales) - Number(totals[0]!.refunds);
    } else if (by === 'attribute') {
      const [items, returns] = await Promise.all([
        this.query(sql`select a->>'name' as attribute, a->>'value' as value, sum(i.total * ${rial}) as amount,
            sum(i.quantity) as quantity, ${seen} as seen
          from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
          cross join lateral jsonb_array_elements(i.attributes) a where ${sold} group by 1, 2`),
        this.query(sql`select a->>'name' as attribute, a->>'value' as value, sum(x.total * ${rial}) as amount, sum(x.quantity) as quantity
          from refunds r join orders o on o.store_id = r.store_id and o.order_id = r.order_id
          cross join lateral (select (e->>'productId')::bigint as product, (e->>'variationId')::bigint as variation,
            sum((e->>'total')::numeric) as total, sum((e->>'quantity')::numeric) as quantity
            from jsonb_array_elements(r.items) e group by 1, 2) x
          cross join lateral (select * from order_items i where i.store_id = r.store_id and i.order_id = r.order_id
            and i.product_id = x.product and i.variation_id = x.variation limit 1) i
          cross join lateral jsonb_array_elements(i.attributes) a
          where ${refunded} group by 1, 2`),
      ]);
      const option = (i: Record<string, unknown>, figures: Partial<Row>) => {
        const attribute = normalize(String(i.attribute));
        const name = normalize(String(i.value));
        const parent = { key: matching(attribute), name: attribute };
        push({ key: `${parent.key}/${matching(name)}`, name, parent, ...figures });
      };
      for (const i of items) option(i, { amount: Number(i.amount), quantity: Number(i.quantity), seen: Number(i.seen) });
      for (const i of returns) option(i, { amount: -Number(i.amount), quantity: -Number(i.quantity) });
    } else if (by === 'coupon') {
      const used = await this.query(sql`select lower(c->>'code') as code, sum((c->>'discount')::numeric * ${rial}) as amount,
          count(*) as quantity,
          sum((select coalesce(sum(i.total), 0) from order_items i where i.store_id = o.store_id and i.order_id = o.order_id) * ${rial}) as sales
        from orders o cross join lateral jsonb_array_elements(o.coupons) c where ${sold} group by 1`);
      for (const c of used) {
        push({ key: String(c.code), name: String(c.code), amount: Number(c.amount), quantity: Number(c.quantity), sales: Number(c.sales) });
      }
    } else {
      const column = {
        province: sql`o.province`, city: sql`o.province || '|' || o.city`,
        payment: sql`o.payment_method`, shipping: sql`o.shipping_method`,
      }[by];
      // Gateways and shipping methods are about money received; places about product sales.
      const money = by === 'payment' || by === 'shipping';
      const pieces = by === 'payment';
      const [sales, returns, units, returned] = await Promise.all([
        this.query(sql`select ${column} as name, count(*) as quantity, sum(${money ? sql`o.total` : sql`
              (select coalesce(sum(i.total), 0) from order_items i where i.store_id = o.store_id and i.order_id = o.order_id)`} * ${rial}) as amount
          from orders o where ${sold} group by 1`),
        this.query(sql`select ${column} as name, sum(${money ? sql`r.total` : sql`(r.total - r.tax - r.shipping)`} * ${rial}) as amount
          from refunds r join orders o on o.store_id = r.store_id and o.order_id = r.order_id
          where ${refunded} group by 1`),
        pieces ? this.query(sql`select ${column} as name, sum(i.quantity) as items
          from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
          where ${sold} group by 1`) : [],
        pieces ? this.query(sql`select ${column} as name,
            sum((select coalesce(sum((x->>'quantity')::numeric), 0) from jsonb_array_elements(r.items) x)) as items
          from refunds r join orders o on o.store_id = r.store_id and o.order_id = r.order_id
          where ${refunded} group by 1`) : [],
      ]);
      const label = (raw: string) => {
        if (by !== 'city') return normalize(raw) || 'نامشخص';
        const [province, city] = raw.split('|').map((part) => normalize(part));
        return `${city || 'نامشخص'}${province ? ` (${province})` : ''}`;
      };
      const groupOf = gatewayGroups(by === 'payment' ? store : undefined);
      const row = (raw: string, figures: Partial<Row>) => {
        const name = label(raw);
        const group = groupOf(name);
        if (group === undefined) return push({ key: matching(name), name, ...figures });
        // Kept apart from the same gateway of a store that does not group it.
        const parent = { key: `group:${matching(group)}`, name: group };
        push({ key: `${parent.key}/${matching(name)}`, name, parent, ...figures });
      };
      for (const r of sales) row(String(r.name), { amount: Number(r.amount), quantity: Number(r.quantity) });
      for (const r of returns) row(String(r.name), { amount: -Number(r.amount) });
      for (const r of units) row(String(r.name), { items: Number(r.items) });
      for (const r of returned) row(String(r.name), { items: -Number(r.items) });
    }
    return { rows, unallocated, base };
  }
}
