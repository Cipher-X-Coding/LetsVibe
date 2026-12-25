import { sql } from 'drizzle-orm';
import {
  bigint, boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uuid,
} from 'drizzle-orm/pg-core';
import type { CategoryShare } from '../reports/category-shares.js';

const id = () => uuid('id').primaryKey().defaultRandom();
const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time('created_at').notNull().defaultNow();

export const users = pgTable('users', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').unique(),
  mobile: text('mobile').unique(),
  passwordHash: text('password_hash'),
  createdAt: createdAt(),
}, (t) => [check('users_identity', sql`${t.email} is not null or ${t.mobile} is not null`)]);

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: time('expires_at').notNull(),
});

/** Single-use links that let someone choose a new password. */
export const passwordResets = pgTable('password_resets', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: time('expires_at').notNull(),
});

export const otpCodes = pgTable('otp_codes', {
  id: id(),
  mobile: text('mobile').notNull(),
  purpose: text('purpose', { enum: ['login', 'link'] }).notNull(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: time('expires_at').notNull(),
  consumedAt: time('consumed_at'),
  createdAt: createdAt(),
}, (t) => [index('otp_codes_mobile').on(t.mobile, t.createdAt)]);

/** What a payment gateway keeps of the money paid through it, and when it hands over the rest. */
export interface GatewayTerms {
  gateway: string;
  /** Its fee, and the tax it takes besides, both in percent of the amount paid. */
  percent: number; tax?: number;
  /** Parts of each Jalali month's sales, each on a day some months later; none means at once. */
  stages?: { share: number; months: number; day: number }[];
  /** What it kept before it changed: each rate held for sales before its date (YYYY-MM-DD). */
  earlier?: { before: string; percent: number; tax?: number }[];
}

export interface StorePaymentGroup {
  name: string;
  gateways: string[];
  target?: { amount?: number; currency?: string; quantity?: number } | null;
  /** Empty or omitted means that this group has no person allocation. */
  shares?: CategoryShare[];
}

export const workspaces = pgTable('workspaces', {
  id: id(),
  name: text('name').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  /** Unit of the combined view of all stores. */
  displayUnit: text('display_unit', { enum: ['IRT', 'IRR'] }).notNull().default('IRT'),
  /** From when the cash is counted, starting at nothing; null until the owner begins. */
  cashSince: date('cash_since'),
  /** What the business had and owed besides money when counting began, for the balance sheet. */
  openings: jsonb('openings').$type<{ assets: number; loans: number; currency: string }>(),
  createdAt: createdAt(),
});

export const stores = pgTable('stores', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  url: text('url').notNull(),
  /** Encrypted signing key of the plugin; null when disconnected. */
  secret: text('secret'),
  currency: text('currency').notNull().default('IRT'),
  timezone: text('timezone').notNull().default('UTC'),
  piiEnabled: boolean('pii_enabled').notNull().default(false),
  /** Order statuses that count as a sale, and the Iranian unit to show; null follows the store. */
  saleStatuses: text('sale_statuses').array().notNull().default(['processing', 'completed']),
  displayUnit: text('display_unit', { enum: ['IRT', 'IRR'] }),
  /** The owner's names for sets of payment gateways, such as online and in person. A group can also carry its own monthly goal. */
  paymentGroups: jsonb('payment_groups').$type<StorePaymentGroup[]>().notNull().default([]),
  /** The gateway group the dashboard opens on; null means every gateway, and '' means ungrouped gateways. */
  defaultChannel: text('default_channel'),
  /** Whether the dashboard shows the sales of each gateway group. */
  groupsOnDashboard: boolean('groups_on_dashboard').notNull().default(true),
  /** What each payment gateway keeps of the money paid through it, in percent. */
  gatewayFees: jsonb('gateway_fees').$type<GatewayTerms[]>().notNull().default([]),
  /** Which warnings the owner has turned off, and how long a paid order may wait before it is late. */
  alerts: jsonb('alerts').$type<{ off: string[]; delayedDays: number }>().notNull().default({ off: [], delayedDays: 3 }),
  /** The net sales hoped for each Persian month. */
  monthlyTarget: jsonb('monthly_target').$type<{ amount: number; currency: string }>(),
  /** Pieces of goods hoped for each Persian month; unlike orders, a quantity of three counts as three. */
  monthlyQuantityTarget: numeric('monthly_quantity_target', { precision: 14, scale: 4 }),
  /** Orders still waiting in the plugin's queue, and the size of the history import. */
  pending: integer('pending').notNull().default(0),
  importTotal: integer('import_total').notNull().default(0),
  importDone: integer('import_done').notNull().default(0),
  lastSyncAt: time('last_sync_at'),
  /** When the latest whole picture of the stock arrived. */
  stockAt: time('stock_at'),
  /** Since when receipts of goods are being noticed. */
  arrivalsSince: time('arrivals_since'),
  /** When the plugin last told of the unfinished carts, and how many of them had no phone number. */
  cartsAt: time('carts_at'),
  anonymousCarts: integer('anonymous_carts').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [unique('stores_workspace_id').on(t.workspaceId, t.id), unique('stores_workspace_url').on(t.workspaceId, t.url)]);

/** Each time someone was contacted. Kept as a history, to tell what came of it; the lists go by the latest. */
export const followups = pgTable('followups', {
  storeId: uuid('store_id').notNull().references(() => stores.id, { onDelete: 'cascade' }),
  /** The person: their phone's digits, or failing that the order (`o:<id>`). */
  person: text('person').notNull(),
  at: time('at').notNull(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  note: text('note').notNull().default(''),
  /** The list they were contacted from: order, cart, due or slipping. */
  source: text('source').notNull().default('order'),
}, (t) => [primaryKey({ columns: [t.storeId, t.person, t.at] })]);

/** What the shop had in stock in the latest picture it sent; `quantity` is null when it is not counted. */
export const stock = pgTable('stock', {
  storeId: uuid('store_id').notNull().references(() => stores.id, { onDelete: 'cascade' }),
  productId: bigint('product_id', { mode: 'number' }).notNull(),
  /** 0 for a product, also one whose variations share its stock. */
  variationId: bigint('variation_id', { mode: 'number' }).notNull(),
  productName: text('product_name').notNull(),
  name: text('name').notNull(),
  quantity: numeric('quantity', { precision: 14, scale: 4 }),
  status: text('status').notNull(),
  /** The address of its small picture in the shop; empty when there is none. */
  image: text('image').notNull().default(''),
  snapshotAt: bigint('snapshot_at', { mode: 'number' }).notNull(),
  /** What one piece cost the shop, where the site says. */
  cost: numeric('cost', { precision: 20, scale: 4 }),
  /** Pieces in orders that had been taken out of this stock when the picture was taken. */
  held: numeric('held', { precision: 14, scale: 4 }),
}, (t) => [primaryKey({ columns: [t.storeId, t.productId, t.variationId] })]);

/** Goods received: noticed from the stock going up, or written down by a person. */
export const arrivals = pgTable('arrivals', {
  id: uuid('id').primaryKey().defaultRandom(),
  storeId: uuid('store_id').notNull().references(() => stores.id, { onDelete: 'cascade' }),
  productId: bigint('product_id', { mode: 'number' }).notNull(),
  variationId: bigint('variation_id', { mode: 'number' }).notNull(),
  at: time('at').notNull(),
  received: numeric('received', { precision: 14, scale: 4 }).notNull(),
  /** What was still there when these came. */
  before: numeric('before', { precision: 14, scale: 4 }).notNull(),
  manual: boolean('manual').notNull().default(false),
}, (t) => [index('arrivals_item').on(t.storeId, t.productId, t.variationId)]);

/** Carts that hold something and whose owner is known by a phone number; replaced as a whole each time. */
export const carts = pgTable('carts', {
  storeId: uuid('store_id').notNull().references(() => stores.id, { onDelete: 'cascade' }),
  /** A keyed hash of the shop's own session. */
  key: text('key').notNull(),
  /** When the cart was last changed. */
  at: time('at').notNull(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  total: numeric('total', { precision: 20, scale: 4 }).notNull(),
  items: jsonb('items').$type<{ name: string; quantity: number }[]>().notNull(),
}, (t) => [primaryKey({ columns: [t.storeId, t.key] })]);

export const connectCodes = pgTable('connect_codes', {
  codeHash: text('code_hash').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  expiresAt: time('expires_at').notNull(),
});

const money = (name: string) => numeric(name, { precision: 20, scale: 4 }).notNull();
const storeId = () => uuid('store_id').notNull().references(() => stores.id, { onDelete: 'cascade' });
const externalId = (name: string) => bigint(name, { mode: 'number' }).notNull();

export interface Customer { name: string; mobile: string; email: string; address: string }

export const orders = pgTable('orders', {
  storeId: storeId(),
  orderId: externalId('order_id'),
  /** When the plugin read the order. Older snapshots never overwrite newer ones. */
  snapshotAt: bigint('snapshot_at', { mode: 'number' }).notNull(),
  /** Deleted orders stay as tombstones so a late, older snapshot cannot revive them. */
  deleted: boolean('deleted').notNull().default(false),
  number: text('number').notNull(),
  status: text('status').notNull(),
  currency: text('currency').notNull(),
  total: money('total'),
  totalTax: money('total_tax'),
  shippingTotal: money('shipping_total'),
  shippingTax: money('shipping_tax'),
  discountTotal: money('discount_total'),
  feeTotal: money('fee_total'),
  paymentMethod: text('payment_method').notNull(),
  shippingMethod: text('shipping_method').notNull(),
  province: text('province').notNull(),
  city: text('city').notNull(),
  customerKey: text('customer_key').notNull(),
  /** Which way the buyer came; null from plugins before 0.11.0 and for orders WooCommerce recorded nothing of. */
  source: jsonb('source').$type<{ type: string; name: string; medium: string; campaign: string }>(),
  customer: jsonb('customer').$type<Customer>(),
  coupons: jsonb('coupons').$type<{ code: string; discount: number }[]>().notNull(),
  createdAt: time('created_at').notNull(),
  paidAt: time('paid_at'),
}, (t) => [
  primaryKey({ columns: [t.storeId, t.orderId] }),
  index('orders_sale_date').on(t.storeId, sql`coalesce(${t.paidAt}, ${t.createdAt})`),
]);

export const orderItems = pgTable('order_items', {
  storeId: uuid('store_id').notNull(),
  orderId: externalId('order_id'),
  itemId: externalId('item_id'),
  productId: externalId('product_id'),
  variationId: externalId('variation_id'),
  name: text('name').notNull(),
  /** Name of the parent product; empty for data sent by older plugin versions. */
  productName: text('product_name').notNull().default(''),
  quantity: numeric('quantity', { precision: 14, scale: 4 }).notNull(),
  total: money('total'),
  tax: money('tax'),
  categories: jsonb('categories').$type<{ id: number; name: string }[]>().notNull(),
  /** A variation's options, e.g. colour and size; empty for data sent by plugins before 0.5.0. */
  attributes: jsonb('attributes').$type<{ name: string; value: string }[]>().notNull().default([]),
  /** The first cost the plugin reported for one piece; null while unknown, which is not zero. */
  unitCost: numeric('unit_cost', { precision: 20, scale: 4 }),
  /** The cost was first read well after the sale, so it is today's rather than that day's. */
  costEstimated: boolean('cost_estimated').notNull().default(false),
}, (t) => [
  primaryKey({ columns: [t.storeId, t.orderId, t.itemId] }),
  foreignKey({ columns: [t.storeId, t.orderId], foreignColumns: [orders.storeId, orders.orderId] }).onDelete('cascade'),
]);

export const refunds = pgTable('refunds', {
  storeId: uuid('store_id').notNull(),
  orderId: externalId('order_id'),
  refundId: externalId('refund_id'),
  createdAt: time('created_at').notNull(),
  total: money('total'),
  tax: money('tax'),
  shipping: money('shipping'),
  items: jsonb('items').$type<{ productId: number; variationId: number; quantity: number; total: number; tax: number }[]>().notNull(),
}, (t) => [
  primaryKey({ columns: [t.storeId, t.refundId] }),
  index('refunds_date').on(t.storeId, t.createdAt),
  foreignKey({ columns: [t.storeId, t.orderId], foreignColumns: [orders.storeId, orders.orderId] }).onDelete('cascade'),
]);

/** Non-owner users of a workspace. The owner is `workspaces.owner_id`. */
export const members = pgTable('members', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sections: text('sections').array().notNull(),
  allStores: boolean('all_stores').notNull(),
  /** The member sees counts only; the API leaves every money figure out. */
  hideAmounts: boolean('hide_amounts').notNull().default(false),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })]);

export const memberStores = pgTable('member_stores', {
  workspaceId: uuid('workspace_id').notNull(),
  userId: uuid('user_id').notNull(),
  storeId: uuid('store_id').notNull(),
}, (t) => [
  primaryKey({ columns: [t.workspaceId, t.userId, t.storeId] }),
  foreignKey({ columns: [t.workspaceId, t.userId], foreignColumns: [members.workspaceId, members.userId] })
    .onDelete('cascade'),
  // Guarantees a member can only be granted a store of the same workspace.
  foreignKey({ columns: [t.workspaceId, t.storeId], foreignColumns: [stores.workspaceId, stores.id] })
    .onDelete('cascade'),
]);

/** The owner's dashboard layout choice for one person and one store. */
export const dashboardPreferences = pgTable('dashboard_preferences', {
  workspaceId: uuid('workspace_id').notNull(),
  storeId: uuid('store_id').notNull(),
  userId: uuid('user_id').notNull(),
  widgets: text('widgets').array().notNull(),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.workspaceId, t.storeId, t.userId] }),
  // Keep the store and workspace together, and remove preferences with their owner.
  foreignKey({ columns: [t.workspaceId, t.storeId], foreignColumns: [stores.workspaceId, stores.id] })
    .onDelete('cascade'),
  foreignKey({ columns: [t.userId], foreignColumns: [users.id] }).onDelete('cascade'),
  index('dashboard_preferences_user').on(t.workspaceId, t.userId),
]);

/**
 * A person the owner can name before that person has an account.  A real
 * member can also have one of these rows; it gives the owner a stable identity
 * for a share even while the invitation is still pending.
 */
export const workspacePeople = pgTable('workspace_people', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (t) => [
  unique('workspace_people_workspace_user').on(t.workspaceId, t.userId),
  index('workspace_people_workspace').on(t.workspaceId),
]);

export const invites = pgTable('invites', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  /** The predefined person this link introduces, when one was chosen. */
  personId: uuid('person_id').references(() => workspacePeople.id, { onDelete: 'set null' }),
  tokenHash: text('token_hash').notNull().unique(),
  label: text('label').notNull(),
  sections: text('sections').array().notNull(),
  allStores: boolean('all_stores').notNull(),
  storeIds: uuid('store_ids').array().notNull(),
  hideAmounts: boolean('hide_amounts').notNull().default(false),
  expiresAt: time('expires_at').notNull(),
  acceptedAt: time('accepted_at'),
  createdAt: createdAt(),
});

/** A custom occasion (key is null), or the owner's correction of a built-in one for one year. */
export const occasions = pgTable('occasions', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  key: text('key'),
  year: integer('year'),
  name: text('name').notNull(),
  from: date('from_date').notNull(),
  to: date('to_date').notNull(),
}, (t) => [unique('occasions_override').on(t.workspaceId, t.key, t.year)]);

/** Money the business pays out, written down by a person. */
export const expenses = pgTable('expenses', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  amount: money('amount'),
  currency: text('currency').notNull(),
  /** Buying goods takes cash, but its cost reaches profit only as the goods are sold. */
  kind: text('kind', { enum: ['expense', 'purchase', 'asset', 'repayment', 'vat', 'draw', 'capital', 'loan'] }).notNull(),
  /** The value added tax within the amount, which can be set off against the tax on sales. */
  vat: numeric('vat', { precision: 20, scale: 4 }).notNull().default('0'),
  /** Of an expense; see CATEGORIES. */
  category: text('category').notNull().default(''),
  /** The gateway group it belongs to, by name; '' is shared by the whole business. */
  channel: text('channel').notNull().default(''),
  /** Of an advertising expense: the channel it bought, see AD_CHANNELS. */
  source: text('source').notNull().default(''),
  /** Bought on account: owed to `party` until `due`, and no money has moved on `date`. */
  party: text('party').notNull().default(''),
  due: date('due'),
  paidOn: date('paid_on'),
  /** `cash` takes the money then; a cheque takes it itself. */
  paidBy: text('paid_by', { enum: ['cash', 'cheque', 'endorsed'] }),
  /** Paid again on the same day of every Jalali month, up to `until` when given. */
  monthly: boolean('monthly').notNull().default(false),
  date: date('date').notNull(),
  until: date('until'),
  createdAt: createdAt(),
}, (t) => [index('expenses_workspace').on(t.workspaceId)]);

/**
 * A cheque, taken for a sale made outside the site or written to pay. Money moves only when a person says
 * it has cleared; one taken in may instead be passed on to someone else.
 */
export const cheques = pgTable('cheques', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  direction: text('direction', { enum: ['in', 'out'] }).notNull(),
  amount: money('amount'),
  currency: text('currency').notNull(),
  /** Who it came from, or is written to. */
  party: text('party').notNull(),
  number: text('number').notNull().default(''),
  /** The day it was taken or written. */
  issued: date('issued').notNull(),
  due: date('due').notNull(),
  /** What a written one pays for, or what a taken one is when it is not for a sale. */
  kind: text('kind', { enum: ['expense', 'purchase', 'asset', 'settlement', 'repayment', 'vat', 'draw', 'capital', 'loan'] }),
  /** The value added tax within the amount. */
  vat: numeric('vat', { precision: 20, scale: 4 }).notNull().default('0'),
  /** Of an expense paid by this cheque. */
  category: text('category').notNull().default(''),
  /** The gateway group it belongs to, by name; '' is shared by the whole business. */
  channel: text('channel').notNull().default(''),
  /** What the goods sold for a taken one had cost; null when not known. */
  cost: numeric('cost', { precision: 20, scale: 4 }),
  status: text('status', { enum: ['pending', 'cleared', 'bounced', 'spent'] }).notNull().default('pending'),
  statusOn: date('status_on'),
  spentTo: text('spent_to'),
  spentKind: text('spent_kind', { enum: ['expense', 'purchase', 'asset', 'settlement', 'repayment', 'vat', 'draw'] }),
  createdAt: createdAt(),
}, (t) => [index('cheques_workspace').on(t.workspaceId)]);

/** What a gateway actually paid into the account, to check against what it should have. */
export const deposits = pgTable('deposits', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  gateway: text('gateway').notNull(),
  amount: money('amount'),
  currency: text('currency').notNull(),
  date: date('date').notNull(),
  createdAt: createdAt(),
}, (t) => [index('deposits_workspace').on(t.workspaceId)]);

/** The server's own key pair for notifications; one row. */
export const pushKeys = pgTable('push_keys', {
  id: integer('id').primaryKey(),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
});

/** A device that asked to be told of news in a workspace. */
export const pushSubscriptions = pgTable('push_subscriptions', {
  endpoint: text('endpoint').notNull(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  kinds: text('kinds').array().notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.endpoint, t.workspaceId] })]);

/** What a device has already been told, so it hears it once. */
export const pushSent = pgTable('push_sent', {
  endpoint: text('endpoint').notNull(),
  key: text('key').notNull(),
  at: time('at').notNull(),
}, (t) => [primaryKey({ columns: [t.endpoint, t.key] })]);
