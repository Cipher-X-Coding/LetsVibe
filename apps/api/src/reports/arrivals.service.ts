import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { arrivals, stock } from '../db/schema.js';
import type { ReportStore } from './report.service.js';
import { localDate, zone } from './timezone.js';

const DAY = 86_400_000;
/** Younger than this, a delivery has not shown its pace. */
const YOUNG = 7;
/** Speed is compared over at most this many days. */
const COMPARE = 60;
const PEERS = 5;

export interface Delivery {
  /** Empty for an estimate, where no receipt is known. */
  id: string;
  store: string; storeName: string; key: string; productId: number; variationId: number; product: string; variation: string;
  at: string; /** The calendar day in this store's timezone, ready for a date input. */
  date: string; received: number | null; before: number | null; manual: boolean; estimated: boolean;
  /** A later delivery of the same thing has come. */
  over: boolean;
  sold: number; percent: number | null; days: number; perDay: number;
  daysToFirst: number | null; daysToHalf: number | null; daysToMost: number | null; soldOut: boolean;
  quantity: number | null; daysLeft: number | null;
  speed: 'fast' | 'slow' | 'usual' | null;
}

interface Sale { at: number; quantity: number }

/** How fast each delivery sells, from the day it came until it is gone or the next one comes. */
@Injectable()
export class ArrivalService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async report(list: (ReportStore & { arrivalsSince?: Date | null })[], clock = new Date()) {
    const rows: Delivery[] = [];
    for (const store of list) {
      const items = await this.db.select().from(stock).where(eq(stock.storeId, store.id));
      if (!items.length) continue;
      const received = await this.db.select().from(arrivals).where(eq(arrivals.storeId, store.id)).orderBy(arrivals.at);
      const statuses = sql.join(store.saleStatuses.map((s) => sql`${s}`), sql`, `);
      const { rows: lines } = await this.db.execute<{ product: string; variation: string; at: string; quantity: string; category: string | null }>(sql`
        with sold as (
          select i.order_id, i.product_id, i.variation_id, coalesce(o.paid_at, o.created_at) as at, sum(i.quantity) as quantity,
            max(i.categories->0->>'name') as category
          from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
          where o.store_id = ${store.id} and not o.deleted and o.status in (${statuses}) and i.product_id <> 0
          group by 1, 2, 3, 4),
        back as (
          select r.order_id, (e->>'productId')::bigint as product_id, (e->>'variationId')::bigint as variation_id,
            sum((e->>'quantity')::numeric) as quantity
          from refunds r cross join lateral jsonb_array_elements(r.items) e where r.store_id = ${store.id} group by 1, 2, 3)
        select s.product_id as product, s.variation_id as variation, s.at, s.category,
          greatest(0, s.quantity - coalesce(b.quantity, 0)) as quantity
        from sold s left join back b on b.order_id = s.order_id and b.product_id = s.product_id and b.variation_id = s.variation_id
        order by s.at`);
      const own = new Set(items.map((i) => `${i.productId}:${i.variationId}`));
      const sales = new Map<string, Sale[]>();
      const categories = new Map<string, string>();
      for (const l of lines) {
        const exact = `${l.product}:${l.variation}`;
        const key = own.has(exact) ? exact : `${l.product}:0`;
        if (!Number(l.quantity)) continue;
        sales.set(key, [...(sales.get(key) ?? []), { at: +new Date(l.at), quantity: Number(l.quantity) }]);
        if (l.category) categories.set(key, l.category);
      }

      const cycles: { row: Delivery; sales: Sale[]; at: number; available: number; age: number; category: string }[] = [];
      for (const item of items) {
        const sku = `${item.productId}:${item.variationId}`;
        const quantity = item.quantity === null ? null : Number(item.quantity);
        const base = {
          store: store.id, storeName: store.name ?? '', key: `${store.id}:${sku}`, productId: item.productId,
          variationId: item.variationId, product: item.productName, variation: item.name, quantity,
        };
        const theirs = sales.get(sku) ?? [];
        const came = received.filter((a) => a.productId === item.productId && a.variationId === item.variationId);
        if (!came.length) {
          // From before receipts were noticed: only what has sold since the first sale can be told.
          if (quantity === null || !theirs.length) continue;
          const first = theirs[0]!.at;
          const sold = theirs.reduce((n, s) => n + s.quantity, 0);
          const days = Math.max(1, (clock.getTime() - first) / DAY);
          rows.push({
            ...base, id: '', at: new Date(first).toISOString(), date: localDate(store.timezone, new Date(first)),
            received: null, before: null, manual: false, estimated: true, over: false,
            sold, percent: null, days: Math.round(days), perDay: sold / Math.max(YOUNG, days), daysToFirst: null, daysToHalf: null,
            daysToMost: null, soldOut: quantity <= 0, daysLeft: quantity > 0 ? Math.floor(quantity / (sold / Math.max(YOUNG, days))) : null,
            speed: null,
          });
          continue;
        }
        came.forEach((a, i) => {
          const at = a.at.getTime();
          const end = came[i + 1]?.at.getTime() ?? Infinity;
          const available = Number(a.before) + Number(a.received);
          const during = theirs.filter((s) => s.at >= at && s.at < end);
          let sold = 0;
          let half: number | null = null;
          let most: number | null = null;
          let gone: number | null = null;
          for (const s of during) {
            sold += s.quantity;
            const days = Math.floor((s.at - at) / DAY);
            if (sold >= available * 0.5) half ??= days;
            if (sold >= available * 0.8) most ??= days;
            if (sold >= available) gone ??= s.at;
          }
          const age = (Math.min(clock.getTime(), end) - at) / DAY;
          // Once it is all gone, the empty days after are not held against it.
          const selling = Math.max(1, gone === null ? age : (gone - at) / DAY);
          const perDay = sold / selling;
          const over = end !== Infinity;
          const row: Delivery = {
            ...base, id: a.id, at: a.at.toISOString(), date: localDate(store.timezone, a.at),
            received: Number(a.received), before: Number(a.before), manual: a.manual,
            estimated: false, over, sold, percent: available > 0 ? Math.min(100, (sold / available) * 100) : null,
            days: Math.max(0, Math.floor(age)), perDay, daysToFirst: during.length ? Math.floor((during[0]!.at - at) / DAY) : null,
            daysToHalf: half, daysToMost: most, soldOut: gone !== null,
            daysLeft: !over && gone === null && perDay > 0 && quantity !== null && quantity > 0 ? Math.floor(quantity / perDay) : null,
            speed: null,
          };
          rows.push(row);
          cycles.push({ row, sales: during, at, available, age: gone === null ? age : Infinity, category: categories.get(sku) ?? '' });
        });
      }

      // Fast or slow is said against the others at the same age, in its own category when that has enough.
      const soldBy = (c: (typeof cycles)[number], days: number) =>
        Math.min(1, c.sales.filter((s) => s.at < c.at + days * DAY).reduce((n, s) => n + s.quantity, 0) / c.available);
      for (const c of cycles) {
        const age = Math.min(COMPARE, (clock.getTime() - c.at) / DAY, c.row.over ? c.row.days : Infinity);
        if (age < YOUNG || c.available <= 0) continue;
        const others = cycles.filter((o) => o !== c && o.available > 0 && o.age >= age);
        const alike = others.filter((o) => c.category && o.category === c.category);
        const peers = alike.length >= PEERS ? alike : others;
        if (peers.length < PEERS) continue;
        const shares = peers.map((o) => soldBy(o, age)).sort((a, b) => a - b);
        const middle = (shares[Math.floor((shares.length - 1) / 2)]! + shares[Math.ceil((shares.length - 1) / 2)]!) / 2;
        const mine = soldBy(c, age);
        c.row.speed = mine > 0 && mine >= middle * 1.5 ? 'fast' : mine < middle / 1.5 ? 'slow' : 'usual';
      }
    }
    for (const r of rows) r.perDay = Math.round(r.perDay * 100) / 100;
    rows.sort((a, b) => b.at.localeCompare(a.at));
    const since = list.flatMap((s) => (s.arrivalsSince ? [s.arrivalsSince.getTime()] : []));
    return { since: since.length ? new Date(Math.max(...since)).toISOString() : null, rows };
  }

  /** A delivery written down or corrected by a person. The day is in the shop's own time. */
  async save(store: ReportStore, input: { id?: string; productId?: number; variationId?: number; date: string; received: number; before: number }, clock = new Date()) {
    const tz = zone(store.timezone);
    const dayOf = (at: Date) => localDate(tz.name, at);
    if (input.date > dayOf(clock)) throw new BadRequestException('تاریخ ورود نمی‌تواند در آینده باشد');
    const { rows } = await this.db.execute<{ at: string }>(sql`select (${input.date}::timestamp at time zone ${tz.sql}) as at`);
    const midnight = new Date(rows[0]!.at);
    const values = { received: String(input.received), before: String(input.before), manual: true };
    if (input.id) {
      const [found] = await this.db.select().from(arrivals).where(and(eq(arrivals.id, input.id), eq(arrivals.storeId, store.id)));
      if (!found) throw new NotFoundException('پیدا نشد');
      // The same day keeps its hour.
      await this.db.update(arrivals).set({ ...values, at: dayOf(found.at) === input.date ? found.at : midnight }).where(eq(arrivals.id, input.id));
      return;
    }
    const [item] = await this.db.select().from(stock)
      .where(and(eq(stock.storeId, store.id), eq(stock.productId, input.productId!), eq(stock.variationId, input.variationId!)));
    if (!item) throw new NotFoundException('پیدا نشد');
    await this.db.insert(arrivals).values({ ...values, storeId: store.id, productId: item.productId, variationId: item.variationId, at: midnight });
  }

  async remove(storeId: string, id: string) {
    await this.db.delete(arrivals).where(and(eq(arrivals.id, id), eq(arrivals.storeId, storeId)));
  }
}
