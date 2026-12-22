import { sql } from 'drizzle-orm';
import {
  boolean, check, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uuid,
} from 'drizzle-orm/pg-core';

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

export const workspaces = pgTable('workspaces', {
  id: id(),
  name: text('name').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  createdAt: createdAt(),
});

export const stores = pgTable('stores', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  url: text('url').notNull(),
  createdAt: createdAt(),
}, (t) => [unique('stores_workspace_id').on(t.workspaceId, t.id)]);

/** Non-owner users of a workspace. The owner is `workspaces.owner_id`. */
export const members = pgTable('members', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sections: text('sections').array().notNull(),
  allStores: boolean('all_stores').notNull(),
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

export const invites = pgTable('invites', {
  id: id(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  label: text('label').notNull(),
  sections: text('sections').array().notNull(),
  allStores: boolean('all_stores').notNull(),
  storeIds: uuid('store_ids').array().notNull(),
  expiresAt: time('expires_at').notNull(),
  acceptedAt: time('accepted_at'),
  createdAt: createdAt(),
});
