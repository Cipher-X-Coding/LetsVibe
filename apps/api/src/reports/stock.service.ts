import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { stock } from '../db/schema.js';
import type { ReportStore } from './report.service.js';

const DAY = 86_400_000;
/** Running out within this many days is worth a warning. */
export const SOON_DAYS = 14;
/** A thing first sold a day ago has not shown its pace yet; it is not measured over less than this. */
const SHORTEST = 7;

export interface StockRow {
  store: string; storeName: string; key: string; product: string; variation: string;
  quantity: number | null;
  /** Pieces sold and kept in the window, and the pace that makes. */
  sold: number; perDay: number;
  daysLeft: number | null;
  state: 'out' | 'soon' | 'enough' | 'idle' | 'uncounted';
}

/** How long what is in stock lasts at the pace it has been selling. */
@Injectable()
export class StockService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Pictures by `store:product:variation`, and by `store:product` for lists that add variations up.
   * A variable product has no row of its own unless its variations share stock, so one of theirs stands in.
   */
  async images(storeIds: string[]): Promise<Record<string, string>> {
    const rows = await this.db.select({ store: stock.storeId, product: stock.productId, variation: stock.variationId, image: stock.image })
      .from(stock).where(and(inArray(stock.storeId, storeIds), ne(stock.image, ''))).orderBy(stock.variationId);
    const found: Record<string, string> = {};
    for (const r of rows) {
      found[`${r.store}:${r.product}`] ??= r.image;
      if (r.variation) found[`${r.store}:${r.product}:${r.variation}`] = r.image;
    }
    return found;
  }

  async stock(stores: (ReportStore & { stockAt?: Date | null })[], window: number, clock = new Date()) {
    const since = new Date(clock.getTime() - window * DAY).toISOString();
    const rows: StockRow[] = [];
    for (const store of stores) {
      const items = await this.db.select().from(stock).where(eq(stock.storeId, store.id));
      if (!items.length) continue;
      const statuses = sql.join(store.saleStatuses.map((s) => sql`${s}`), sql`, `);
      const sold = (await this.db.execute(sql`
        with sold as (
          select i.product_id, i.variation_id, coalesce(o.paid_at, o.created_at) as at, sum(i.quantity) as quantity, o.order_id
          from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
          where o.store_id = ${store.id} and not o.deleted and o.status in (${statuses}) and i.product_id <> 0
          group by 1, 2, 3, o.order_id),
        back as (
          select r.order_id, (e->>'productId')::bigint as product_id, (e->>'variationId')::bigint as variation_id,
            sum((e->>'quantity')::numeric) as quantity
          from refunds r cross join lateral jsonb_array_elements(r.items) e where r.store_id = ${store.id} group by 1, 2, 3)
        select s.product_id as product, s.variation_id as variation, min(s.at) as first,
          coalesce(sum(greatest(0, s.quantity - coalesce(b.quantity, 0))) filter (where s.at >= ${since}), 0) as quantity
        from sold s left join back b on b.order_id = s.order_id and b.product_id = s.product_id and b.variation_id = s.variation_id
        group by 1, 2`)).rows as unknown as { product: string; variation: string; first: string; quantity: string }[];

      // A variation without a row of its own draws on its product's stock.
      const own = new Set(items.map((i) => `${i.productId}:${i.variationId}`));
      const drawn = new Map<string, { sold: number; first: number }>();
      for (const s of sold) {
        const exact = `${s.product}:${s.variation}`;
        const key = own.has(exact) ? exact : `${s.product}:0`;
        const entry = drawn.get(key) ?? { sold: 0, first: Infinity };
        entry.sold += Number(s.quantity);
        entry.first = Math.min(entry.first, new Date(s.first).getTime());
        drawn.set(key, entry);
      }

      for (const item of items) {
        const key = `${item.productId}:${item.variationId}`;
        const found = drawn.get(key);
        const quantity = item.quantity === null ? null : Number(item.quantity);
        const count = found?.sold ?? 0;
        const days = found ? Math.min(window, Math.max(SHORTEST, Math.ceil((clock.getTime() - found.first) / DAY))) : window;
        const perDay = count / days;
        // Stock below zero is on back-order; either way there is nothing to sell from.
        const out = item.status === 'outofstock' || (quantity !== null && quantity <= 0);
        const daysLeft = out || quantity === null || !perDay ? null : Math.floor(quantity / perDay);
        rows.push({
          store: store.id, storeName: store.name ?? '', key: `${store.id}:${key}`,
          product: item.productName, variation: item.name, quantity,
          sold: Math.round(count * 100) / 100, perDay: Math.round(perDay * 100) / 100, daysLeft,
          state: out ? 'out' : quantity === null ? 'uncounted' : daysLeft === null ? 'idle' : daysLeft <= SOON_DAYS ? 'soon' : 'enough',
        });
      }
    }
    // What runs out first comes first; among the finished, what was selling fastest.
    rows.sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || b.perDay - a.perDay || (b.quantity ?? 0) - (a.quantity ?? 0));
    const times = stores.flatMap((s) => (s.stockAt ? [s.stockAt.getTime()] : []));
    return {
      window,
      /** The oldest of the pictures shown. */
      updatedAt: times.length ? new Date(Math.min(...times)).toISOString() : null,
      missing: stores.filter((s) => !s.stockAt).map((s) => s.name ?? ''),
      rows,
    };
  }
}
