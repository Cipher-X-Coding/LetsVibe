import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/db.js';
import { arrivals, stock, stores } from '../db/schema.js';
import type { StockBody } from './payload.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Receipts typed in within this long of each other are one delivery. */
const SAME_DELIVERY = 86_400_000;
/** Orders from this long before the noticing began are still followed, as they may yet be cancelled. */
const BEFORE_START = 60 * 86_400_000;

/**
 * Looks at one page of a stock picture before it is written, and notes what has been received.
 *
 * A sale, a cancellation or a restocked return moves pieces between the shelf and the orders without
 * changing their sum; only goods coming in (or a correction by hand) raises it. So a receipt is a rise of
 * both that sum and the number on the shelf. Returns the sum's order part for each item, to be kept.
 */
export async function noticeArrivals(tx: Tx, storeId: string, body: StockBody, clock = new Date()) {
  const held = new Map<string, number>();
  if (!body.items.length) return held;
  const [store] = await tx.select().from(stores).where(eq(stores.id, storeId));
  if (!store) return held;
  const anchor = store.arrivalsSince ?? clock;
  if (!store.arrivalsSince) await tx.update(stores).set({ arrivalsSince: anchor }).where(eq(stores.id, storeId));
  /** A whole picture has been taken since the start, so something not in it is new. */
  const settled = !!store.arrivalsSince && !!store.stockAt && store.stockAt >= store.arrivalsSince;
  const importing = store.importDone < store.importTotal;

  const products = [...new Set(body.items.map((i) => i.productId))];
  const known = await tx.select().from(stock).where(and(eq(stock.storeId, storeId), inArray(stock.productId, products)));
  const before = new Map(known.map((r) => [`${r.productId}:${r.variationId}`, r]));
  // A variation without a row of its own draws on its product's stock.
  const own = new Set([...before.keys(), ...body.items.map((i) => `${i.productId}:${i.variationId}`)]);

  const statuses = [...new Set([...store.saleStatuses.filter((s) => s !== 'refunded'), 'on-hold', 'processing', 'completed'])];
  const list = (values: (string | number)[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);
  const { rows } = await tx.execute<{ product: string; variation: string; quantity: string; ever: boolean }>(sql`
    select i.product_id as product, i.variation_id as variation,
      sum(case when o.created_at >= ${new Date(anchor.getTime() - BEFORE_START).toISOString()} then
        i.quantity - coalesce((select sum((e->>'quantity')::numeric) from refunds r cross join lateral jsonb_array_elements(r.items) e
          where r.store_id = i.store_id and r.order_id = i.order_id and (e->>'productId')::bigint = i.product_id
          and (e->>'variationId')::bigint = i.variation_id), 0)
          / (select count(*) from order_items x where x.store_id = i.store_id and x.order_id = i.order_id
            and x.product_id = i.product_id and x.variation_id = i.variation_id)
        else 0 end) as quantity,
      true as ever
    from order_items i join orders o on o.store_id = i.store_id and o.order_id = i.order_id
    where i.store_id = ${storeId} and i.product_id in (${list(products)}) and not o.deleted and o.status in (${list(statuses)})
    group by 1, 2`);
  const sold = new Set<string>();
  for (const r of rows) {
    const exact = `${r.product}:${r.variation}`;
    const key = own.has(exact) ? exact : `${r.product}:0`;
    sold.add(key);
    held.set(key, (held.get(key) ?? 0) + Number(r.quantity));
  }

  if (importing) return held;
  for (const item of body.items) {
    const key = `${item.productId}:${item.variationId}`;
    const row = before.get(key);
    const quantity = item.quantity;
    if (quantity === null || (row && row.snapshotAt >= body.snapshotAt)) continue;
    let received = 0;
    if (!row) {
      // Something new in the shop, not a thing that was hidden and shown again.
      if (settled && !sold.has(key)) received = quantity;
    } else if (row.quantity !== null && row.held !== null) {
      const up = quantity - Number(row.quantity);
      const taken = (held.get(key) ?? 0) - Number(row.held);
      if (up > 0) received = up + taken;
    }
    if (received <= 0) continue;
    const same = and(eq(arrivals.storeId, storeId), eq(arrivals.productId, item.productId), eq(arrivals.variationId, item.variationId));
    const [last] = await tx.select().from(arrivals)
      .where(and(same, eq(arrivals.manual, false), gt(arrivals.at, new Date(clock.getTime() - SAME_DELIVERY))))
      .orderBy(desc(arrivals.at)).limit(1);
    if (last) {
      await tx.update(arrivals).set({ received: String(Number(last.received) + received) }).where(eq(arrivals.id, last.id));
    } else {
      await tx.insert(arrivals).values({
        storeId, productId: item.productId, variationId: item.variationId, at: clock,
        received: String(received), before: String(Math.max(0, quantity - received)),
      });
    }
  }
  return held;
}
