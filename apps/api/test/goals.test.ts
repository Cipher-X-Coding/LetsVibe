import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { stores } from '../src/db/schema.js';
import { syncBody } from '../src/sync/payload.js';
import { SyncService } from '../src/sync/sync.service.js';
import { testDb } from './helpers.js';

let server: Awaited<ReturnType<typeof testDb>>;
let app: Awaited<ReturnType<typeof createApp>>;
let base: string;

before(async () => {
  server = await testDb();
  app = await createApp(loadConfig({}), server.db, { rateLimit: false, log: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
after(async () => {
  await app?.close();
  await server?.stop();
});

function client() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}/api/${path}`, {
      method, headers: { 'x-ravand': '1', 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const data: any = await res.json().catch(() => null);
    return { status: res.status, body: data };
  };
}

const order = (id: number, method: string, total: number, items: { id: number; productId: number; quantity: number; total: number }[], refunds: unknown[] = []) => ({
  id, number: String(id), status: 'completed', currency: 'IRT', total, totalTax: 0, shippingTotal: 0, shippingTax: 0,
  discountTotal: 0, feeTotal: 0, paymentMethod: method, shippingMethod: 'پست', province: 'تهران', city: 'تهران', customerKey: '',
  customer: null, coupons: [], createdAt: new Date().toISOString(), paidAt: new Date().toISOString(), refunds,
  items: items.map((i) => ({
    ...i, variationId: 0, name: `کالا ${i.productId}`, tax: 0, categories: [], attributes: [], unitCost: 0,
  })),
});

describe('monthly money and piece goals', () => {
  it('counts pieces rather than orders and scopes each gateway group', async () => {
    const owner = client();
    await owner('POST', 'auth/register', { name: 'مالک', email: 'goals@example.com', password: 'password123' });
    const me = await owner('GET', 'auth/me');
    const w = `workspaces/${me.body.workspaces[0].id}`;
    const [store] = await server.db.insert(stores).values({
      workspaceId: w.split('/')[1]!, name: 'شعبه', url: 'https://goals.test', currency: 'IRT', timezone: 'UTC',
    }).returning();
    const now = new Date().toISOString();
    await new SyncService(server.db).apply(store!.id, syncBody.parse({
      store: { name: store!.name, currency: 'IRT', timezone: 'UTC', piiEnabled: false },
      snapshotAt: 1, deleted: [], pending: 0, importTotal: 0, importDone: 0,
      orders: [
        // Two pieces and three pieces in one order: five pieces, one order.
        order(1, 'online', 1000, [{ id: 1, productId: 1, quantity: 2, total: 600 }, { id: 2, productId: 2, quantity: 3, total: 400 }], [{
          id: 90, createdAt: now, total: 300, tax: 0, shipping: 0,
          items: [{ productId: 1, variationId: 0, quantity: 1, total: 300, tax: 0 }],
        }]),
        order(2, 'physical', 500, [{ id: 1, productId: 3, quantity: 4, total: 500 }]),
        // This order is in no configured group and must not enter either group goal.
        order(3, 'other', 200, [{ id: 1, productId: 4, quantity: 7, total: 200 }]),
      ],
    }));
    const path = `${w}/stores/${store!.id}`;
    const groups = [
      { name: 'آنلاین', gateways: ['online'], target: { amount: 5000, currency: 'IRT', quantity: 10 } },
      { name: 'حضوری', gateways: ['physical'], target: { quantity: 5, currency: 'IRT' } },
    ];
    const saved = await owner('PATCH', `${path}/settings`, {
      saleStatuses: ['completed'], displayUnit: null, paymentGroups: groups,
      monthlyTarget: { amount: 10_000, currency: 'IRT' }, monthlyQuantityTarget: 30,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const settings = await owner('GET', `${path}/settings`);
    assert.equal(settings.body.monthlyQuantityTarget, 30);
    assert.deepEqual(settings.body.paymentGroups[0].target, { amount: 5000, currency: 'IRT', quantity: 10 });

    const target = await owner('GET', `${path}/target`);
    assert.equal(target.status, 200, JSON.stringify(target.body));
    const goals = new Map<string, any>(target.body.month.goals.map((g: any): [string, any] => [g.key, g]));
    assert.deepEqual([goals.get('store:amount').target, goals.get('store:amount').achieved], [10_000, 1400]);
    assert.deepEqual([goals.get('store:quantity').target, goals.get('store:quantity').achieved], [30, 15]);
    assert.deepEqual([goals.get('group:آنلاین:amount').target, goals.get('group:آنلاین:amount').achieved], [5000, 700]);
    assert.deepEqual([goals.get('group:آنلاین:quantity').target, goals.get('group:آنلاین:quantity').achieved], [10, 4]);
    assert.deepEqual([goals.get('group:حضوری:quantity').target, goals.get('group:حضوری:quantity').achieved], [5, 4]);
    assert.equal(goals.has('group:other:quantity'), false);

    // A member who may not see money still gets piece goals, but no money figures.
    const member = client();
    const { token } = (await owner('POST', `${w}/invites`, { label: 'همکار', sections: ['overview'], allStores: true, hideAmounts: true })).body;
    await member('POST', 'auth/register', { name: 'همکار', email: 'goal-member@example.com', password: 'password123' });
    await member('POST', 'invites/accept', { token });
    const restricted = await member('GET', `${path}/target`);
    assert.equal(restricted.status, 200);
    const hidden = new Map<string, any>(restricted.body.month.goals.map((g: any): [string, any] => [g.key, g]));
    assert.equal(hidden.get('store:amount').target, undefined);
    assert.equal(hidden.get('store:amount').achieved, undefined);
    assert.equal(hidden.get('group:آنلاین:amount').target, undefined);
    assert.equal(hidden.get('store:quantity').target, 30);
    assert.equal(hidden.get('store:quantity').achieved, 15);

    // In the combined view, equal goals from two stores add up, while a store
    // without that goal does not contribute its sales to it.
    const [second] = await server.db.insert(stores).values({
      workspaceId: w.split('/')[1]!, name: 'شعبهٔ دوم', url: 'https://goals-two.test', currency: 'IRT', timezone: 'UTC',
    }).returning();
    await new SyncService(server.db).apply(second!.id, syncBody.parse({
      store: { name: second!.name, currency: 'IRT', timezone: 'UTC', piiEnabled: false },
      snapshotAt: 1, deleted: [], pending: 0, importTotal: 0, importDone: 0,
      orders: [order(1, 'online', 200, [{ id: 1, productId: 8, quantity: 2, total: 200 }])],
    }));
    assert.equal((await owner('PATCH', `${w}/stores/${second!.id}/settings`, {
      saleStatuses: ['completed'], displayUnit: null, monthlyQuantityTarget: 10,
      paymentGroups: [{ name: 'آنلاین', gateways: ['online'], target: { quantity: 5, currency: 'IRT' } }],
    })).status, 200);
    const combined = await owner('GET', `${w}/stores/all/target`);
    const all = new Map<string, any>(combined.body.month.goals.map((g: any): [string, any] => [g.key, g]));
    assert.deepEqual([all.get('store:quantity').target, all.get('store:quantity').achieved], [40, 17]);
    assert.deepEqual([all.get('group:آنلاین:quantity').target, all.get('group:آنلاین:quantity').achieved], [15, 6]);
    assert.deepEqual(all.get('group:آنلاین:quantity').stores, ['شعبه', 'شعبهٔ دوم']);
    assert.deepEqual([all.get('store:amount').target, all.get('store:amount').achieved], [10_000, 1400]);

    const valid = { saleStatuses: ['completed'], displayUnit: null, paymentGroups: groups };
    assert.equal((await owner('PATCH', `${path}/settings`, { ...valid, monthlyQuantityTarget: -1 })).status, 400);
    assert.equal((await owner('PATCH', `${path}/settings`, {
      ...valid,
      paymentGroups: [{ name: 'آنلاین', gateways: ['online'], target: { quantity: -1 } }],
    })).status, 400);
  });
});
