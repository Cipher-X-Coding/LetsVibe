import { noticeArrivals } from './arrivals.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { carts, orderItems, orders, refunds, stock, stores } from '../db/schema.js';
import { zoneName } from '../reports/timezone.js';
import type { CartsBody, StockBody, SyncBody } from './payload.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const amount = (n: number) => String(n);
/** A cost read this soon after the order is taken to be the cost of that day; an outage may delay it. */
const SAME_TIME = 3 * 86_400_000;

@Injectable()
export class SyncService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Idempotent: repeating or reordering requests leads to the same data. */
  async apply(storeId: string, body: SyncBody): Promise<number[]> {
    return this.db.transaction(async (tx) => {
      // Locks the store row, so batches of one store are applied one at a time.
      await tx.update(stores).set({
        ...body.store,
        timezone: zoneName(body.store.timezone),
        pending: body.pending, importTotal: body.importTotal, importDone: body.importDone,
        lastSyncAt: new Date(),
      }).where(eq(stores.id, storeId));

      const purchases = new Set<number>();
      for (const order of body.orders) {
        const written = await this.upsert(tx, storeId, body.snapshotAt, order, body.store.piiEnabled);
        // Only the plugin's live changes ask for a notification. A history
        // import, and a stale batch that did not win the snapshot, stay quiet.
        if (written !== undefined && body.notify.includes(order.id)) purchases.add(written);
      }
      if (body.deleted.length) await this.remove(tx, storeId, body.snapshotAt, body.deleted);
      // Turning customer details off in the plugin also erases what was stored before.
      if (!body.store.piiEnabled) {
        await tx.update(orders).set({ customer: null })
          .where(and(eq(orders.storeId, storeId), sql`${orders.customer} is not null`));
        await tx.delete(carts).where(eq(carts.storeId, storeId));
      }
      return [...purchases];
    });
  }

  /** All the unfinished carts as they are now. */
  async applyCarts(storeId: string, body: CartsBody): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.update(stores).set({ cartsAt: new Date(), anonymousCarts: body.anonymous }).where(eq(stores.id, storeId));
      await tx.delete(carts).where(eq(carts.storeId, storeId));
      const rows = [...new Map(body.carts.map((c) => [c.key, { ...c, storeId, total: amount(c.total) }])).values()];
      if (rows.length) await tx.insert(carts).values(rows);
    });
  }

  /** Pages of one picture of the stock; the last one removes what the picture no longer has. */
  async applyStock(storeId: string, body: StockBody): Promise<void> {
    await this.db.transaction(async (tx) => {
      const held = await noticeArrivals(tx, storeId, body);
      for (const { quantity, cost, ...item } of body.items) {
        const row = { ...item, storeId, cost: cost === null ? null : amount(cost), snapshotAt: body.snapshotAt, quantity: quantity === null ? null : amount(quantity),
          held: amount(held.get(`${item.productId}:${item.variationId}`) ?? 0) };
        await tx.insert(stock).values(row).onConflictDoUpdate({
          target: [stock.storeId, stock.productId, stock.variationId], set: row, setWhere: lt(stock.snapshotAt, body.snapshotAt),
        });
      }
      if (body.done) {
        await tx.delete(stock).where(and(eq(stock.storeId, storeId), lt(stock.snapshotAt, body.snapshotAt)));
        await tx.update(stores).set({ stockAt: new Date() }).where(eq(stores.id, storeId));
      }
    });
  }

  private async upsert(
    tx: Tx, storeId: string, snapshotAt: number, order: SyncBody['orders'][number], pii: boolean,
  ): Promise<number | undefined> {
    const { id: orderId, items, refunds: orderRefunds, ...o } = order;
    const row = {
      ...o, storeId, orderId, snapshotAt, deleted: false,
      customer: pii ? o.customer : null,
      total: amount(o.total), totalTax: amount(o.totalTax),
      shippingTotal: amount(o.shippingTotal), shippingTax: amount(o.shippingTax),
      discountTotal: amount(o.discountTotal), feeTotal: amount(o.feeTotal),
    };
    const written = await tx.insert(orders).values(row).onConflictDoUpdate({
      target: [orders.storeId, orders.orderId], set: row, setWhere: lt(orders.snapshotAt, snapshotAt),
    }).returning({ id: orders.orderId });
    if (!written.length) return;

    // A later price of the product must not change what a sold line cost, so the first one known stays.
    const known = new Map((await tx.select().from(orderItems)
      .where(and(eq(orderItems.storeId, storeId), eq(orderItems.orderId, orderId))))
      .filter((i) => i.unitCost !== null)
      .map((i) => [`${i.itemId}:${i.productId}:${i.variationId}`, i]));
    const late = Date.now() - Math.max(o.createdAt.getTime(), o.paidAt?.getTime() ?? 0) > SAME_TIME;

    await this.removeChildren(tx, storeId, [orderId]);
    if (items.length) {
      await tx.insert(orderItems).values(items.map(({ id, unitCost, ...item }) => {
        const before = known.get(`${id}:${item.productId}:${item.variationId}`);
        return {
          ...item, storeId, orderId, itemId: id,
          quantity: amount(item.quantity), total: amount(item.total), tax: amount(item.tax),
          unitCost: before ? before.unitCost : unitCost === null ? null : amount(unitCost),
          costEstimated: before ? before.costEstimated : unitCost !== null && late,
        };
      }));
    }
    if (orderRefunds.length) {
      await tx.insert(refunds).values(orderRefunds.map(({ id, ...refund }) => ({
        ...refund, storeId, orderId, refundId: id,
        total: amount(refund.total), tax: amount(refund.tax), shipping: amount(refund.shipping),
      })));
    }
    return orderId;
  }

  private async remove(tx: Tx, storeId: string, snapshotAt: number, ids: number[]): Promise<void> {
    const empty = {
      snapshotAt, deleted: true, number: '', status: 'deleted', currency: '',
      total: '0', totalTax: '0', shippingTotal: '0', shippingTax: '0', discountTotal: '0', feeTotal: '0',
      paymentMethod: '', shippingMethod: '', province: '', city: '', customerKey: '', customer: null, source: null,
      coupons: [], createdAt: new Date(0), paidAt: null,
    };
    const written = await tx.insert(orders)
      .values([...new Set(ids)].map((orderId) => ({ ...empty, storeId, orderId })))
      .onConflictDoUpdate({
        target: [orders.storeId, orders.orderId], set: empty, setWhere: lt(orders.snapshotAt, snapshotAt),
      }).returning({ id: orders.orderId });
    if (written.length) await this.removeChildren(tx, storeId, written.map((w) => w.id));
  }

  private async removeChildren(tx: Tx, storeId: string, ids: number[]): Promise<void> {
    await tx.delete(orderItems).where(and(eq(orderItems.storeId, storeId), inArray(orderItems.orderId, ids)));
    await tx.delete(refunds).where(and(eq(refunds.storeId, storeId), inArray(refunds.orderId, ids)));
  }
}
