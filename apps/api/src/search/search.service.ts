import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { normalize } from '../reports/breakdown.service.js';
import { group, type ReportStore } from '../reports/report.service.js';
import { CERTAIN, fold, phoneDigits, score, TRANSLATE_FROM, TRANSLATE_TO, type Query } from './text.js';

export const KINDS = ['order', 'customer', 'product', 'variation', 'category', 'coupon', 'city', 'province', 'gateway', 'shipping'] as const;
export type Kind = (typeof KINDS)[number];

/** What a user may be shown: goods and places, orders with names and phones, and money. */
export interface Sight { catalog: boolean; people: boolean; amounts: boolean }

export interface Money { amount: number; currency: string }
export interface Ref { kind: Kind; store: string; id: string }
export interface Hit extends Ref {
  title: string;
  subtitle: string;
  /** A buyer's phone is separate from the display name, and only sent with people access. */
  phone?: string;
  /** For orders, the status and date are worded by the page. */
  status?: string;
  date?: string;
  money?: Money;
  count?: number;
}
export type Fact = { label: string } & ({ text: string } | { count: number } | { money: Money } | { date: string } | { status: string });
export interface Row { title: string; subtitle?: string; phone?: string; status?: string; date?: string; money?: Money; count?: number; ref?: Ref }
export interface Detail { kind: Kind; title: string; store: string; facts: Fact[]; lists: { title: string; rows: Row[] }[] }

const PEOPLE: Kind[] = ['order', 'customer'];
export const allowed = (sight: Sight, kind: Kind) => (PEOPLE.includes(kind) ? sight.people : sight.catalog);

const folded = (column: SQL) => sql`translate(lower(${column}), ${TRANSLATE_FROM}, ${TRANSLATE_TO})`;
const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;
const date = (value: unknown) => new Date(value as string).toISOString();
const soldAt = sql`coalesce(o.paid_at, o.created_at)`;
const statusList = (store: ReportStore) => sql.join([...new Set([...store.saleStatuses, 'refunded'])].map((s) => sql`${s}`), sql`, `);
const refunded = sql`coalesce((select sum(r.total) from refunds r where r.store_id = o.store_id and r.order_id = o.order_id), 0)`;
const phone = sql`regexp_replace(regexp_replace(translate(coalesce(o.customer->>'mobile', ''), ${TRANSLATE_FROM}, ${TRANSLATE_TO}), '[^0-9]', '', 'g'), '^(0098|98|0)', '')`;

/** The unit a store's money is shown in, and how to get there from each order's own. */
export function units(store: ReportStore, unitOfAll?: 'IRT' | 'IRR') {
  const iranian = group(store.currency) === 'IR';
  const shown = iranian ? (unitOfAll ?? store.displayUnit ?? store.currency) : store.currency;
  const rate = iranian
    ? sql`(case when o.currency = ${shown} then 1 when o.currency = 'IRT' then 10 when o.currency = 'IRR' then 0.1 else 0 end)`
    : sql`(case when o.currency = ${shown} then 1 else 0 end)`;
  return { shown, rate };
}

interface ItemRow {
  product: string; variation: string; name: string; parent: string; attributes: { name: string; value: string }[] | null;
  quantity: string; amount: string; orders: string; last: string;
}

/** Search over everything the stores have sent, and the card shown for each thing found. */
@Injectable()
export class SearchService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async rows<T>(query: SQL) {
    return (await this.db.execute(query)).rows as unknown as T[];
  }

  /** Found things of each kind, best first; `limit` bounds each kind and `total` tells how many there were. */
  async search(stores: ReportStore[], query: Query, sight: Sight, limit: number, only?: Kind, unitOfAll?: 'IRT' | 'IRR') {
    const found = new Map<Kind, { total: number; hits: (Hit & { score: number })[] }>();
    const add = (kind: Kind, hits: (Hit & { score: number })[], total = hits.length) => {
      const into = found.get(kind) ?? { total: 0, hits: [] };
      into.total += total;
      into.hits.push(...hits);
      found.set(kind, into);
    };
    const wanted = (kind: Kind) => allowed(sight, kind) && (!only || only === kind);
    const several = stores.length > 1;

    for (const store of query.text ? stores : []) {
      const { shown, rate } = units(store, unitOfAll);
      const where = (text: string) => (several ? [text, store.name].filter(Boolean).join(' · ') : text);
      const money = (amount: unknown) => (sight.amounts ? { amount: Number(amount), currency: shown } : undefined);
      const ref = (kind: Kind, id: string) => ({ kind, store: store.id, id });

      // Every word in one of the fields a person is known by, or the number itself.
      const hay = folded(sql`concat_ws(' ', o.customer->>'name', o.customer->>'email', o.customer->>'address')`);
      const person: SQL[] = [sql`(${sql.join(query.words.map((w) => sql`${hay} like ${like(w)}`), sql` and `)})`,
        sql`replace(${hay}, ' ', '') like ${like(query.joined)}`];
      const digits = phoneDigits(query.text);
      const numeric = /^[\d\s+\-(),٬]+$/.test(query.text);
      if (numeric && digits.length >= 4) person.push(sql`${phone} like ${like(digits)}`);
      const exact = numeric ? query.text.replace(/[\s,٬]/g, '') : '';

      if (wanted('order')) {
        const any = [...person, sql`${folded(sql`o.number`)} like ${like(query.text)}`];
        // A number may also be what an order came to, written in the shown unit.
        if (sight.amounts && /^\d{4,15}$/.test(exact)) any.push(sql`o.total * ${rate} = ${exact}::numeric`);
        const hits = await this.rows<Record<string, string>>(sql`
          select o.order_id as id, o.number, o.status, o.total * ${rate} as total, ${soldAt} as at,
            o.customer->>'name' as name, o.customer->>'mobile' as mobile, o.city, count(*) over() as all
          from orders o where o.store_id = ${store.id} and not o.deleted and (${sql.join(any, sql` or `)})
          order by (${folded(sql`o.number`)} = ${query.text}) desc, ${soldAt} desc limit ${limit}`);
        add('order', hits.map((h) => ({
          ...ref('order', String(h.id)), title: `سفارش ${h.number}`, subtitle: where([h.name, h.city].filter(Boolean).join('، ')),
          phone: h.mobile || undefined, status: h.status, date: date(h.at), money: money(h.total), score: fold(h.number!) === query.text ? 100 : 40,
        })), Number(hits[0]?.all ?? 0));
      }

      if (wanted('customer')) {
        const hits = await this.rows<Record<string, string> & { customer: { name: string; mobile: string; email: string } | null }>(sql`
          with keys as (
            select distinct o.customer_key from orders o
            where o.store_id = ${store.id} and not o.deleted and o.customer_key <> '' and o.customer is not null
              and (${sql.join(person, sql` or `)}))
          select o.customer_key as id,
            (array_agg(o.customer order by ${soldAt} desc) filter (where o.customer is not null))[1] as customer,
            count(*) filter (where o.status in (${statusList(store)})) as orders,
            coalesce(sum((o.total - ${refunded}) * ${rate}) filter (where o.status in (${statusList(store)})), 0) as total,
            max(${soldAt}) as at, count(*) over() as all
          from orders o join keys k on k.customer_key = o.customer_key
          where o.store_id = ${store.id} and not o.deleted
          group by o.customer_key order by orders desc, at desc limit ${limit}`);
        add('customer', hits.map((h) => ({
          ...ref('customer', h.id!), title: h.customer?.name || h.customer?.mobile || h.customer?.email || 'بی‌نام',
          subtitle: where(h.customer?.mobile || h.customer?.email || ''), count: Number(h.orders), date: date(h.at), money: money(h.total),
          score: score(query, h.customer?.name ?? '') || 40,
        })), Number(hits[0]?.all ?? 0));
      }

      /** Distinct names are few, so they are matched here, where a misspelling can be forgiven. */
      const named = <T>(kind: Kind, list: T[], name: (row: T) => string, hit: (row: T) => Omit<Hit, 'kind' | 'store' | 'id'> & { id: string }) => {
        add(kind, list.flatMap((row) => {
          const points = score(query, name(row));
          return points ? [{ ...hit(row), kind, store: store.id, score: points }] : [];
        }));
      };

      if (wanted('product') || wanted('variation')) {
        const items = await this.items(store, rate);
        const products = new Map<string, { id: string; name: string; quantity: number; amount: number; last: string; variations: number }>();
        for (const i of items) {
          const id = Number(i.product) ? String(i.product) : `n:${i.parent}`;
          const found = products.get(id) ?? { id, name: i.parent, quantity: 0, amount: 0, last: '', variations: 0 };
          found.quantity += Number(i.quantity);
          found.amount += Number(i.amount);
          if (Number(i.variation)) found.variations++;
          if (date(i.last) > found.last) Object.assign(found, { last: date(i.last), name: i.parent });
          products.set(id, found);
        }
        if (wanted('product')) {
          named('product', [...products.values()], (p) => p.name, (p) => ({
            id: p.id, title: p.name, subtitle: where(p.variations ? `${p.variations.toLocaleString('fa-IR')} تنوع` : ''),
            count: p.quantity, date: p.last, money: money(p.amount),
          }));
        }
        if (wanted('variation')) {
          named('variation', items.filter((i) => Number(i.variation)),
            // The options are part of what a variation is called, whether or not the line's name carries them.
            (i) => `${i.name} ${(i.attributes ?? []).map((a) => a.value).join(' ')}`,
            (i) => ({
              id: `${i.product}:${i.variation}`, title: i.name,
              subtitle: where((i.attributes ?? []).map((a) => `${a.name}: ${a.value}`).join('، ')),
              count: Number(i.quantity), date: date(i.last), money: money(i.amount),
            }));
        }
      }

      for (const [kind, source] of Object.entries(this.sources(store)) as [Kind, Source][]) {
        if (!wanted(kind)) continue;
        const list = await this.rows<{ name: string; orders: string; last: string }>(sql`
          select ${source.name} as name, count(distinct o.order_id) as orders, max(${soldAt}) as last
          from orders o ${source.join ?? sql``}
          where o.store_id = ${store.id} and not o.deleted and o.status in (${statusList(store)}) and ${source.name} <> ''
          group by 1`);
        named(kind, list, (r) => source.title(r.name), (r) => ({
          id: r.name, title: source.title(r.name), subtitle: where(''), count: Number(r.orders), date: date(r.last),
        }));
      }
    }

    const groups = KINDS.flatMap((kind) => {
      const entry = found.get(kind);
      if (!entry?.hits.length) return [];
      // Guesses are only offered where nothing matched as written.
      const certain = entry.hits.filter((h) => h.score >= CERTAIN);
      const hits = (certain.length ? certain : entry.hits)
        .sort((a, b) => b.score - a.score || (b.date ?? '').localeCompare(a.date ?? ''));
      const total = PEOPLE.includes(kind) ? entry.total : hits.length;
      return [{ kind, total, best: hits[0]!.score, guessed: !certain.length, hits: hits.slice(0, limit).map(({ score: _, ...hit }) => hit) }];
    });
    // The kind with the closest match comes first; the sort keeps the usual order between equals.
    return { groups: groups.sort((a, b) => b.best - a.best).map(({ best: _, ...g }) => g) };
  }

  /** Every product and variation ever sold, with what was ordered of each. */
  private items(store: ReportStore, rate: SQL, filter: SQL = sql`true`) {
    return this.rows<ItemRow>(sql`
      select i.product_id as product, i.variation_id as variation,
        (array_agg(i.name order by ${soldAt} desc))[1] as name,
        (array_agg(coalesce(nullif(i.product_name, ''), i.name) order by ${soldAt} desc))[1] as parent,
        (array_agg(i.attributes order by ${soldAt} desc))[1] as attributes,
        sum(i.quantity) as quantity, sum(i.total * ${rate}) as amount, count(distinct o.order_id) as orders, max(${soldAt}) as last
      from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
      where o.store_id = ${store.id} and not o.deleted and o.status in (${statusList(store)}) and ${filter}
      group by i.product_id, i.variation_id, case when i.product_id = 0 then i.name end`);
  }

  /** The kinds that are simply a value orders carry. */
  private sources(store: ReportStore): Partial<Record<Kind, Source>> {
    const same = (name: string) => normalize(name);
    return {
      category: {
        name: sql`c->>'name'`, title: same,
        join: sql`join order_items i on i.store_id = o.store_id and i.order_id = o.order_id cross join lateral jsonb_array_elements(i.categories) c`,
      },
      coupon: { name: sql`lower(c->>'code')`, title: same, join: sql`cross join lateral jsonb_array_elements(o.coupons) c` },
      city: {
        name: sql`case when o.city = '' then '' else o.province || '|' || o.city end`,
        title: (raw) => {
          const [province, city] = raw.split('|').map(same);
          return province ? `${city} (${province})` : city!;
        },
      },
      province: { name: sql`o.province`, title: same },
      gateway: { name: sql`o.payment_method`, title: same },
      shipping: { name: sql`o.shipping_method`, title: same },
    };
  }

  /** The card of one thing, or null when the store has no such thing. */
  async detail(store: ReportStore, kind: Kind, id: string, sight: Sight, unitOfAll?: 'IRT' | 'IRR'): Promise<Detail | null> {
    const { shown, rate } = units(store, unitOfAll);
    const money = (label: string, amount: unknown): Fact[] => (sight.amounts ? [{ label, money: { amount: Number(amount), currency: shown } }] : []);
    const amount = (value: unknown) => (sight.amounts ? { amount: Number(value), currency: shown } : undefined);
    const ref = (kind: Kind, id: string) => (allowed(sight, kind) ? { kind, store: store.id, id } : undefined);
    const card = (title: string, facts: Fact[], lists: Detail['lists']): Detail =>
      ({ kind, title, store: store.name ?? '', facts, lists: lists.filter((l) => l.rows.length) });
    const sale = sql`o.status in (${statusList(store)})`;
    const mine = (filter: SQL) => sql`o.store_id = ${store.id} and not o.deleted and ${filter}`;

    /** The latest orders answering a condition, for those who may see orders. */
    const orders = async (filter: SQL) => (!sight.people ? [] : (await this.rows<Record<string, string>>(sql`
      select o.order_id as id, o.number, o.status, o.total * ${rate} as total, ${soldAt} as at,
        o.customer->>'name' as name, o.customer->>'mobile' as mobile
      from orders o where ${mine(filter)} order by ${soldAt} desc limit 30`)).map((o): Row => ({
      title: `سفارش ${o.number}`, subtitle: o.name ?? '', phone: o.mobile || undefined,
      status: o.status, date: date(o.at), money: amount(o.total), ref: ref('order', String(o.id)),
    })));
    const goods = (items: ItemRow[]) => [...items].sort((a, b) => Number(b.quantity) - Number(a.quantity)).slice(0, 20).map((i): Row => ({
      title: i.name, count: Number(i.quantity), money: amount(i.amount),
      ref: Number(i.variation) ? ref('variation', `${i.product}:${i.variation}`) : ref('product', Number(i.product) ? String(i.product) : `n:${i.parent}`),
    }));

    if (kind === 'order') {
      if (!/^\d{1,15}$/.test(id)) return null;
      const [o] = await this.rows<Record<string, never>>(sql`
        select o.*, ${rate} as rate, ${soldAt} as at from orders o where ${mine(sql`o.order_id = ${id}`)}`);
      if (!o) return null;
      const row = o as unknown as Record<string, string> & {
        customer: { name: string; mobile: string; email: string; address: string } | null; coupons: { code: string }[];
      };
      const times = (v: unknown) => Number(v) * Number(row.rate);
      const [items, refunds] = await Promise.all([
        this.rows<Record<string, string>>(sql`select product_id as product, variation_id as variation, name, product_name as parent, quantity, total
          from order_items where store_id = ${store.id} and order_id = ${id} order by item_id`),
        this.rows<Record<string, string>>(sql`select total, created_at as at from refunds where store_id = ${store.id} and order_id = ${id} order by created_at`),
      ]);
      const text = (label: string, value: string | undefined): Fact[] => (value ? [{ label, text: value }] : []);
      const person: Row[] = row.customer_key && row.customer ? [{
        title: row.customer.name || row.customer.mobile || row.customer.email, subtitle: 'همهٔ خریدهای این مشتری',
        ref: ref('customer', row.customer_key),
      }] : [];
      return card(`سفارش ${row.number}`, [
        { label: 'وضعیت', status: row.status! }, { label: 'تاریخ', date: date(row.at) },
        ...money('مبلغ کل', times(row.total)),
        ...(Number(row.discount_total) ? money('تخفیف', times(row.discount_total)) : []),
        ...money('هزینهٔ ارسال', times(row.shipping_total)),
        ...text('درگاه', row.payment_method), ...text('روش ارسال', row.shipping_method),
        ...text('مقصد', [row.province, row.city].filter(Boolean).join('، ')),
        ...text('کوپن', row.coupons.map((c) => c.code).join('، ')),
        ...text('نام', row.customer?.name), ...text('موبایل', row.customer?.mobile),
        ...text('ایمیل', row.customer?.email), ...text('نشانی', row.customer?.address),
      ], [
        { title: 'اقلام', rows: items.map((i) => ({
          title: i.name!, count: Number(i.quantity), money: amount(times(i.total)),
          ref: Number(i.variation) ? ref('variation', `${i.product}:${i.variation}`)
            : ref('product', Number(i.product) ? String(i.product) : `n:${i.parent || i.name}`),
        })) },
        { title: 'مرجوعی‌ها', rows: refunds.map((r) => ({ title: 'استرداد', date: date(r.at), money: amount(times(r.total)) })) },
        { title: 'مشتری', rows: person },
      ]);
    }

    if (kind === 'customer') {
      const filter = sql`o.customer_key = ${id} and o.customer_key <> ''`;
      const [sum] = await this.rows<Record<string, string> & { customer: { name: string; mobile: string; email: string; address: string } | null }>(sql`
        select (array_agg(o.customer order by ${soldAt} desc) filter (where o.customer is not null))[1] as customer,
          count(*) filter (where ${sale}) as orders, coalesce(sum((o.total - ${refunded}) * ${rate}) filter (where ${sale}), 0) as total,
          min(${soldAt}) filter (where ${sale}) as first, max(${soldAt}) filter (where ${sale}) as last
        from orders o where ${mine(filter)}`);
      if (!sum?.customer) return null;
      const { name, mobile, email, address } = sum.customer;
      const count = Number(sum.orders);
      return card(name || mobile || email, [
        ...[['موبایل', mobile], ['ایمیل', email], ['نشانی', address]].flatMap(([label, text]) => (text ? [{ label: label!, text }] : [])),
        { label: 'تعداد خرید', count },
        ...money('جمع خرید', sum.total), ...(count ? money('میانگین هر خرید', Number(sum.total) / count) : []),
        ...(sum.first ? [{ label: 'اولین خرید', date: date(sum.first) }, { label: 'آخرین خرید', date: date(sum.last) }] : []),
      ], [
        { title: 'سفارش‌ها', rows: await orders(filter) },
        { title: 'بیشتر چه خریده', rows: goods(await this.items(store, rate, filter)) },
      ]);
    }

    const recent = sql`${soldAt} > now() - interval '30 days'`;

    if (kind === 'product' || kind === 'variation' || kind === 'category') {
      let item: SQL;
      if (kind === 'category') item = sql`exists (select 1 from jsonb_array_elements(i.categories) c where c->>'name' = ${id})`;
      else if (kind === 'variation') {
        const match = /^(\d{1,15}):(\d{1,15})$/.exec(id);
        if (!match) return null;
        item = sql`i.product_id = ${match[1]} and i.variation_id = ${match[2]}`;
      } else if (id.startsWith('n:')) item = sql`i.product_id = 0 and coalesce(nullif(i.product_name, ''), i.name) = ${id.slice(2)}`;
      else if (/^[1-9]\d{0,14}$/.test(id)) item = sql`i.product_id = ${id}`;
      else return null;

      const items = await this.items(store, rate, item);
      if (!items.length) return null;
      const latest = items.reduce((a, b) => (date(b.last) > date(a.last) ? b : a));
      const has = sql`exists (select 1 from order_items i where i.store_id = o.store_id and i.order_id = o.order_id and ${item})`;
      const [sum] = await this.rows<Record<string, string>>(sql`
        select count(distinct o.order_id) as orders, coalesce(sum(i.quantity) filter (where ${recent}), 0) as recent
        from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
        where ${mine(sale)} and ${item}`);
      const total = (field: 'quantity' | 'amount') => items.reduce((s, i) => s + Number(i[field]), 0);
      const title = kind === 'category' ? normalize(id) : kind === 'variation' ? latest.name : latest.parent;
      const parent: Row[] = kind === 'variation' ? [{ title: latest.parent, ref: ref('product', String(latest.product)) }] : [];
      return card(title, [
        { label: 'تعداد فروخته‌شده', count: total('quantity') }, { label: 'تعداد در ۳۰ روز اخیر', count: Number(sum!.recent) },
        { label: 'تعداد سفارش', count: Number(sum!.orders) }, ...money('مبلغ فروش', total('amount')),
        { label: 'آخرین فروش', date: date(latest.last) },
        ...(latest.attributes ?? []).filter(() => kind === 'variation').map((a) => ({ label: a.name, text: a.value })),
      ], [
        { title: 'محصول اصلی', rows: parent },
        { title: kind === 'category' ? 'محصولات پرفروش' : 'تنوع‌ها', rows: kind === 'variation' ? []
          : goods(kind === 'product' ? items.filter((i) => Number(i.variation)) : items) },
        { title: 'آخرین سفارش‌ها', rows: await orders(sql`${sale} and ${has}`) },
      ]);
    }

    const source = this.sources(store)[kind]!;
    const has = kind === 'coupon'
      ? sql`exists (select 1 from jsonb_array_elements(o.coupons) c where lower(c->>'code') = ${id})`
      : sql`${source.name} = ${id}`;
    const value = kind === 'coupon'
      ? sql`coalesce((select sum((c->>'discount')::numeric) from jsonb_array_elements(o.coupons) c where lower(c->>'code') = ${id}), 0)`
      : sql`o.total - ${refunded}`;
    const [sum] = await this.rows<Record<string, string>>(sql`
      select count(*) as orders, count(*) filter (where ${recent}) as recent, coalesce(sum((${value}) * ${rate}), 0) as total, max(${soldAt}) as last
      from orders o where ${mine(sale)} and ${has}`);
    if (!Number(sum!.orders)) return null;
    return card(source.title(id), [
      { label: 'تعداد سفارش', count: Number(sum!.orders) }, { label: 'سفارش در ۳۰ روز اخیر', count: Number(sum!.recent) },
      ...money(kind === 'coupon' ? 'جمع تخفیف' : 'مبلغ دریافتی', sum!.total),
      { label: 'آخرین سفارش', date: date(sum!.last) },
    ], [
      { title: 'محصولات پرفروش', rows: goods(await this.items(store, rate, has)) },
      { title: 'آخرین سفارش‌ها', rows: await orders(sql`${sale} and ${has}`) },
    ]);
  }
}

interface Source { name: SQL; join?: SQL; title: (raw: string) => string }
