import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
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
    const text = await res.text();
    return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined, text };
  };
}

async function register(c: ReturnType<typeof client>, name: string, email: string) {
  const response = await c('POST', 'auth/register', { name, email, password: 'password123' });
  assert.equal(response.status, 201, response.text);
  const me = await c('GET', 'auth/me');
  return { userId: me.body.user.id as string, workspaceId: me.body.workspaces[0].id as string };
}

describe('payment-group allocations through the API', () => {
  it('validates exactly 100 percent and returns independent shares in both reports', async () => {
    const owner = client();
    const identity = await register(owner, 'مالک', 'shares-owner@example.com');
    const wid = identity.workspaceId;
    const [store] = await server.db.insert(stores).values({
      workspaceId: wid, name: 'شعبهٔ آزمون', url: 'https://shares.example', currency: 'IRT', timezone: 'Asia/Tehran',
    }).returning();
    const s = `workspaces/${wid}/stores/${store!.id}`;

    const invite = async (name: string, email: string, sections: string[], hideAmounts = false) => {
      const member = client();
      const invitation = await owner('POST', `workspaces/${wid}/invites`, {
        label: name, sections, allStores: true, hideAmounts, storeIds: [],
      });
      assert.equal(invitation.status, 201, invitation.text);
      await register(member, name, email);
      const accepted = await member('POST', 'invites/accept', { token: invitation.body.token });
      assert.equal(accepted.status, 200, accepted.text);
      const me = await member('GET', 'auth/me');
      return { client: member, userId: me.body.user.id as string };
    };
    const second = await invite('دوم', 'shares-second@example.com', ['overview', 'profit']);
    const third = await invite('سوم', 'shares-third@example.com', ['overview', 'profit']);
    const restricted = await invite('محدود', 'shares-restricted@example.com', ['overview']);
    const hidden = await invite('پنهان', 'shares-hidden@example.com', ['overview', 'profit'], true);

    const now = new Date().toISOString();
    await new SyncService(server.db).apply(store!.id, syncBody.parse({
      store: { name: store!.name, currency: 'IRT', timezone: store!.timezone, piiEnabled: true },
      snapshotAt: 1, deleted: [], pending: 0, importTotal: 1, importDone: 1,
      orders: [{
        id: 1, number: '1001', status: 'completed', currency: 'IRT', total: 1_000,
        totalTax: 0, shippingTotal: 0, shippingTax: 0, discountTotal: 0, feeTotal: 0,
        paymentMethod: 'درگاه', shippingMethod: 'پست', province: 'تهران', city: 'تهران',
        customerKey: '', customer: null, coupons: [], createdAt: now, paidAt: now,
        items: [{ id: 1, productId: 1, variationId: 0, name: 'کالا', productName: 'کالا', quantity: 2, total: 1_000, tax: 0, unitCost: 200, categories: [] }],
        refunds: [
          { id: 101, createdAt: now, total: 200, tax: 0, shipping: 0, items: [{ productId: 1, variationId: 0, total: 200, quantity: 1, tax: 0 }] },
          // An unattributed refund reduces profit as well as the gateway fee base.
          { id: 102, createdAt: now, total: 50, tax: 0, shipping: 0, items: [] },
        ],
      }],
    }));

    const group = (shares: unknown) => ({
      saleStatuses: ['completed'], displayUnit: null,
      paymentGroups: [{ name: 'آنلاین', gateways: ['درگاه'], shares }],
      gatewayFees: [{ gateway: 'درگاه', percent: 10, tax: 0, stages: [], earlier: [] }],
    });
    const shares = [
      { userId: identity.userId, basis: 'sales', percent: 40 },
      { userId: second.userId, basis: 'grossProfit', percent: 30 },
      { userId: third.userId, basis: 'netProfit', percent: 30 },
    ];
    // A split below or above 100, a duplicate person, and a foreign workspace
    // member are all rejected before anything is saved.
    assert.equal((await owner('PATCH', `${s}/settings`, group([
      { userId: identity.userId, basis: 'sales', percent: 60 },
      { userId: second.userId, basis: 'netProfit', percent: 30 },
    ]))).status, 400);
    assert.equal((await owner('PATCH', `${s}/settings`, group([
      { userId: identity.userId, basis: 'sales', percent: 100 },
      { userId: second.userId, basis: 'netProfit', percent: 100 },
    ]))).status, 400);
    assert.equal((await owner('PATCH', `${s}/settings`, group([
      { userId: identity.userId, basis: 'sales', percent: 50 },
      { userId: identity.userId, basis: 'netProfit', percent: 50 },
    ]))).status, 400);
    const outsider = client();
    const outsiderIdentity = await register(outsider, 'بیرونی', 'shares-outsider@example.com');
    assert.equal((await owner('PATCH', `${s}/settings`, group([
      { userId: identity.userId, basis: 'sales', percent: 50 },
      { userId: outsiderIdentity.userId, basis: 'netProfit', percent: 50 },
    ]))).status, 400);
    assert.equal((await second.client('PATCH', `${s}/settings`, group(shares))).status, 403);

    assert.equal((await owner('PATCH', `${s}/settings`, group(shares))).status, 200);
    // Two pieces cost 400 in all; one (200) was returned. The remaining
    // sales/cost are 800/200, the fee is 75, and the bare refund is 50.
    // Thus gross profit is 550 and net profit after that fee is 475.
    const expected = [
      [identity.userId, 'sales', 40, 800, 320],
      [second.userId, 'grossProfit', 30, 550, 165],
      [third.userId, 'netProfit', 30, 475, 142.5],
    ];
    const report = await owner('GET', `${s}/report`);
    assert.equal(report.status, 200, report.text);
    assert.deepEqual(report.body.memberShares.map((row: any) => [row.userId, row.basis, row.percent, row.baseAmount, row.amount]), expected);
    const profit = await owner('GET', `${s}/profit`);
    assert.equal(profit.status, 200, profit.text);
    assert.deepEqual(profit.body.memberShares.map((row: any) => [row.userId, row.basis, row.percent, row.baseAmount, row.amount]), expected);
    const narrowed = await owner('GET', `${s}/report?channel=${encodeURIComponent('آنلاین')}`);
    assert.equal(narrowed.status, 200, narrowed.text);
    assert.equal(narrowed.body.memberShares.length, 3);
    const narrowedProfit = await owner('GET', `${s}/profit?group=${encodeURIComponent('آنلاین')}`);
    assert.equal(narrowedProfit.status, 200, narrowedProfit.text);
    assert.deepEqual(narrowedProfit.body.memberShares.map((row: any) => [row.userId, row.basis, row.percent, row.baseAmount, row.amount]), expected);

    const memberView = await second.client('GET', `${s}/report`);
    assert.equal(memberView.status, 200, memberView.text);
    assert.equal(memberView.body.memberShares.length, 3);
    const noProfit = await restricted.client('GET', `${s}/report`);
    assert.equal(noProfit.status, 200, noProfit.text);
    assert.equal(noProfit.body.memberShares, undefined);
    assert.equal((await restricted.client('GET', `${s}/profit`)).status, 403);
    const concealed = await hidden.client('GET', `${s}/report`);
    assert.equal(concealed.status, 200, concealed.text);
    assert.equal(concealed.body.memberShares, undefined);
    assert.equal((await hidden.client('GET', `${s}/profit`)).status, 403);

    // Even a value placed directly in storage cannot be calculated as a partial split.
    await server.db.update(stores).set({
      paymentGroups: [{ name: 'آنلاین', gateways: ['درگاه'], shares: [
        { userId: identity.userId, basis: 'sales', percent: 60 },
        { userId: second.userId, basis: 'netProfit', percent: 30 },
      ] }],
    }).where(eq(stores.id, store!.id));
    assert.equal((await owner('GET', `${s}/report`)).status, 400);

    // Decimal precision is not restricted to two places; the total is what matters.
    assert.equal((await owner('PATCH', `${s}/settings`, group([
      { userId: identity.userId, basis: 'sales', percent: 33.333 },
      { userId: second.userId, basis: 'grossProfit', percent: 33.333 },
      { userId: third.userId, basis: 'netProfit', percent: 33.334 },
    ]))).status, 200);

    // Removing a person cannot leave a stale split that later breaks a report.
    assert.equal((await owner('DELETE', `workspaces/${wid}/members/${third.userId}`)).status, 200);
    const afterRemoval = await owner('GET', `${s}/settings`);
    assert.equal(afterRemoval.status, 200, afterRemoval.text);
    assert.deepEqual(afterRemoval.body.paymentGroups[0].shares, []);
    assert.equal((await owner('GET', `${s}/report`)).body.memberShares, undefined);
  });
});
