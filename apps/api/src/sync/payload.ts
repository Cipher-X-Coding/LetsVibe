import { z } from 'zod';
import { zoneName } from '../reports/timezone.js';

const amount = z.number().finite().min(-1e15).max(1e15);
const id = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const text = (max = 200) => z.string().max(max);
const date = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

export const siteUrl = z.url({ protocol: /^https?$/ }).max(300).transform((v) => v.replace(/\/+$/, '').toLowerCase());

export const storeInfo = z.object({
  name: text().min(1),
  currency: text(10).min(1),
  // Persist the same normalized value that reports use, including their UTC fallback.
  timezone: text(60).min(1).transform(zoneName),
  piiEnabled: z.boolean(),
});

const order = z.object({
  id,
  number: text(60),
  status: text(60),
  currency: text(10),
  total: amount,
  totalTax: amount,
  shippingTotal: amount,
  shippingTax: amount,
  discountTotal: amount,
  feeTotal: amount,
  paymentMethod: text(),
  shippingMethod: text(400),
  province: text(),
  city: text(),
  customerKey: text(100),
  // Plugins before 0.11.0 send none.
  source: z.object({ type: text(20), name: text(200), medium: text(100), campaign: text(200) }).nullable().default(null),
  customer: z.object({ name: text(300), mobile: text(60), email: text(300), address: text(1000) }).nullable(),
  coupons: z.array(z.object({ code: text(), discount: amount })).max(100),
  createdAt: date,
  paidAt: date.nullable(),
  items: z.array(z.object({
    id, productId: id, variationId: id, name: text(500), productName: text(500).default(''), quantity: amount, total: amount, tax: amount,
    categories: z.array(z.object({ id, name: text() })).max(100),
    // What one piece cost the shop; null or absent (plugins before 0.6.0) when not known.
    unitCost: amount.min(0).nullable().default(null),
    attributes: z.array(z.object({ name: text(), value: text() })).max(20).default([]),
  })).max(2000),
  refunds: z.array(z.object({
    id, createdAt: date, total: amount, tax: amount, shipping: amount,
    items: z.array(z.object({ productId: id, variationId: id, quantity: amount, total: amount, tax: amount })).max(2000),
  })).max(500),
});

export const stockBody = z.object({
  snapshotAt: id,
  /** The last page of this picture. */
  done: z.boolean(),
  items: z.array(z.object({
    productId: id, variationId: id, productName: text(500), name: text(500),
    quantity: amount.nullable(), status: text(20),
    // Plugins before 0.10.0 send none.
    cost: amount.nullable().default(null),
    // Plugins before 0.8.0 send none. Only a secure address is kept; the page may load no other.
    image: z.string().max(2000).default('').transform((v) => (/^https:\/\/[^\s"']+$/i.test(v) ? v : '')),
  })).max(500),
});
export type StockBody = z.output<typeof stockBody>;

export const cartsBody = z.object({
  /** Carts with something in them but no phone number; only their count is told. */
  anonymous: id.max(10_000_000),
  carts: z.array(z.object({
    key: text(100).min(1), at: date, name: text(300), phone: text(60).min(1), total: amount,
    items: z.array(z.object({ name: text(500), quantity: amount })).max(100),
  })).max(500),
});
export type CartsBody = z.output<typeof cartsBody>;

export const syncBody = z.object({
  store: storeInfo,
  snapshotAt: id,
  orders: z.array(order).max(100),
  /** Live changes, not the one-time history import; the server still checks the sale status. */
  notify: z.array(id).max(100).default([]),
  deleted: z.array(id).max(500),
  pending: id.max(10_000_000),
  importTotal: id.max(10_000_000),
  importDone: id.max(10_000_000),
});
export type SyncBody = z.output<typeof syncBody>;
