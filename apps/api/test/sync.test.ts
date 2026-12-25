import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { connectCodes, orderItems, orders, refunds, stores } from '../src/db/schema.js';
import { sameSignature, signature } from '../src/sync/secrets.js';
import { SyncService } from '../src/sync/sync.service.js';
import { syncBody } from '../src/sync/payload.js';
import { testDb } from './helpers.js';

let server: Awaited<ReturnType<typeof testDb>>;
let app: Awaited<ReturnType<typeof createApp>>;
let base: string;
let workspace: string;
let cookie: string;

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}/api/${path}`, {
    method, headers: { 'x-ravand': '1', 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0]!;
  return { status: res.status, body: await res.json() as any };
}

const info = { name: 'فروشگاه', currency: 'IRT', timezone: 'Asia/Tehran', piiEnabled: true };

async function connect(url = 'https://Shop.example.com/') {
  const { body } = await call('POST', `workspaces/${workspace}/connect-codes`);
  const res = await fetch(`${base}/api/plugin/connect`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...info, code: body.code, url }),
  });
  return { code: body.code as string, status: res.status, ...(await res.json() as { storeId: string; secret: string }) };
}

async function signed(store: { storeId: string; secret: string }, body: unknown, options: { time?: number; tamper?: boolean; path?: string } = {}) {
  const raw = JSON.stringify(body);
  const time = String(options.time ?? Math.floor(Date.now() / 1000));
  const path = options.path ?? '/api/plugin/sync';
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-ravand-store': store.storeId, 'x-ravand-time': time,
      'x-ravand-signature': signature(store.secret, time, path, raw),
    },
    body: options.tamper ? raw.replace('"pending":0', '"pending":1') : raw,
  });
  return res.status;
}

const order = (id: number, total: number) => ({
  id, number: String(id), status: 'processing', currency: 'IRT', total, totalTax: 0, shippingTotal: 0,
  shippingTax: 0, discountTotal: 0, feeTotal: 0, paymentMethod: 'درگاه', shippingMethod: 'پست',
  province: 'تهران', city: 'تهران', customerKey: 'abc',
  customer: { name: 'مشتری', mobile: '09120000000', email: 'a@b.co', address: 'نشانی' },
  coupons: [], createdAt: '2026-12-01T10:00:00+00:00', paidAt: '2026-12-01T10:05:00+00:00',
  items: [{ id: 1, productId: 5, variationId: 0, name: 'کالا', quantity: 2, total, tax: 0, categories: [{ id: 3, name: 'دسته' }] }],
  refunds: [] as unknown[],
});
const batch = (snapshotAt: number, list: unknown[], deleted: number[] = [], store = info) =>
  ({ store, snapshotAt, orders: list, deleted, pending: 0, importTotal: 2, importDone: 2 });

before(async () => {
  server = await testDb();
  app = await createApp(loadConfig({}), server.db, { rateLimit: false, log: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
  cookie = '';
  await call('POST', 'auth/register', { name: 'مالک', email: 'owner@example.com', password: 'password123' });
  workspace = (await call('GET', 'auth/me')).body.workspaces[0].id;
});

after(async () => {
  await app?.close();
  await server?.stop();
});

describe('connecting a store', () => {
  it('uses a code once, rejects expired ones, and reconnects to the same store', async () => {
    const first = await connect();
    assert.equal(first.status, 200);
    const reuse = await fetch(`${base}/api/plugin/connect`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...info, code: first.code, url: 'https://other.example.com' }),
    });
    assert.equal(reuse.status, 404);

    const { body } = await call('POST', `workspaces/${workspace}/connect-codes`);
    await server.db.update(connectCodes).set({ expiresAt: new Date(0) });
    const expired = await fetch(`${base}/api/plugin/connect`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...info, code: body.code, url: 'https://other.example.com' }),
    });
    assert.equal(expired.status, 404);

    const again = await connect('https://shop.example.com');
    assert.equal(again.storeId, first.storeId);
    assert.notEqual(again.secret, first.secret);
    assert.equal(await signed(first, batch(1, [])), 401, 'the old key must stop working');
    const [row] = await server.db.select().from(stores);
    assert.ok(!row!.secret!.includes(again.secret), 'the key is not stored in clear text');
  });
});

describe('sync', () => {
  it('compares signatures by bytes without throwing on malformed input', () => {
    assert.equal(sameSignature('a'.repeat(64), 'a'.repeat(64)), true);
    assert.equal(sameSignature('a'.repeat(64), 'b'.repeat(64)), false);
    assert.equal(sameSignature('a'.repeat(64), 'é'.repeat(64)), false);
  });

  it('rejects bad signatures, stale timestamps and invalid data', async () => {
    const store = await connect();
    assert.equal(await signed(store, batch(1, []), { tamper: true }), 401);
    assert.equal(await signed({ ...store, secret: 'x'.repeat(43) }, batch(1, [])), 401);
    assert.equal(await signed(store, batch(1, []), { time: Math.floor(Date.now() / 1000) - 600 }), 401);
    assert.equal(await signed(store, batch(1, [{ id: 1 }])), 400);
  });

  it('is idempotent, ignores older snapshots and keeps deletions', async () => {
    const store = await connect();
    const withRefund = {
      ...order(10, 500),
      refunds: [{ id: 11, createdAt: '2026-12-03T00:00:00+00:00', total: 100, tax: 0, shipping: 0, items: [] }],
    };
    assert.equal(await signed(store, batch(100, [withRefund, order(20, 900)])), 200);
    assert.equal(await signed(store, batch(100, [withRefund, order(20, 900)])), 200);
    assert.equal((await server.db.select().from(orders)).length, 2);
    assert.equal((await server.db.select().from(orderItems)).length, 2);
    assert.equal((await server.db.select().from(refunds)).length, 1);

    assert.equal(await signed(store, batch(50, [order(10, 1)])), 200);
    const read = async () => (await server.db.select().from(orders).where(eq(orders.orderId, 10)))[0]!;
    assert.equal(Number((await read()).total), 500);

    assert.equal(await signed(store, batch(200, [order(10, 700)])), 200);
    assert.equal(Number((await read()).total), 700);
    assert.equal((await server.db.select().from(refunds)).length, 0, 'a removed refund disappears');

    assert.equal(await signed(store, batch(300, [], [10])), 200);
    assert.equal(await signed(store, batch(250, [order(10, 700)])), 200);
    assert.equal((await read()).deleted, true);
    const list = (await call('GET', `workspaces/${workspace}/stores`)).body;
    assert.equal(list[0].orderCount, 1);
    assert.equal(list[0].connected, true);
    assert.equal(list[0].secret, undefined);
  });

  it('normalizes a timezone when the service is called directly', async () => {
    const store = await connect();
    const body = {
      ...syncBody.parse(batch(700, [])),
      store: { ...info, timezone: '+0330' },
    };
    await new SyncService(server.db).apply(store.storeId, body);
    const [saved] = await server.db.select().from(stores).where(eq(stores.id, store.storeId));
    assert.equal(saved!.timezone, '+03:30');

    await new SyncService(server.db).apply(store.storeId, {
      ...syncBody.parse(batch(701, [])), store: { ...info, timezone: 'not-a-zone' },
    });
    const [fallback] = await server.db.select().from(stores).where(eq(stores.id, store.storeId));
    assert.equal(fallback!.timezone, 'UTC');
  });

  it('erases customer details when the store turns them off', async () => {
    const store = await connect();
    await signed(store, batch(400, [order(30, 1)]));
    await signed(store, batch(500, [], [], { ...info, piiEnabled: false }));
    const rows = await server.db.select().from(orders);
    assert.ok(rows.every((r) => r.customer === null));
  });

  it('keeps data on disconnect and deletes it only with the confirmed name', async () => {
    const store = await connect();
    const path = `workspaces/${workspace}/stores/${store.storeId}`;
    assert.equal((await call('POST', `${path}/disconnect`)).status, 200);
    assert.equal(await signed(store, batch(600, [])), 401);
    assert.ok((await server.db.select().from(orders)).length > 0);
    assert.equal((await call('DELETE', path, { confirmName: 'نادرست' })).status, 400);
    assert.equal((await call('DELETE', path, { confirmName: info.name })).status, 200);
    assert.equal((await server.db.select().from(orders)).length, 0);
    assert.equal((await server.db.select().from(orderItems)).length, 0);
  });

  it('keeps the carts as last told, and drops them when details are turned off', async () => {
    const store = await connect('https://carts.example.com');
    const cart = { key: 'k1', at: new Date().toISOString(), name: 'سارا', phone: '09120000001', total: 500, items: [{ name: 'کالا', quantity: 2 }] };
    const send = (carts: unknown[]) => signed(store, { anonymous: 3, carts }, { path: '/api/plugin/carts' });
    const count = async () => Number((await server.db.$client.query('select count(*) from carts where store_id = $1', [store.storeId])).rows[0].count);
    assert.equal(await send([cart, { ...cart, key: 'k2' }]), 200);
    assert.equal(await count(), 2);
    assert.equal(await send([cart]), 200);
    assert.equal(await count(), 1);
    assert.equal(await signed(store, batch(1, [], [], { ...info, piiEnabled: false })), 200);
    assert.equal(await count(), 0);
  });
});
