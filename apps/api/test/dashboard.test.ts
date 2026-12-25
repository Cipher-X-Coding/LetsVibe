import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { DashboardService, CHANGE_METRICS } from '../src/reports/dashboard.service.js';
import { ReportService, type ReportQuery } from '../src/reports/report.service.js';
import { stores, users, workspaces } from '../src/db/schema.js';
import { syncBody } from '../src/sync/payload.js';
import { SyncService } from '../src/sync/sync.service.js';
import { SearchService, type Sight } from '../src/search/search.service.js';
import { testDb } from './helpers.js';

let server: Awaited<ReturnType<typeof testDb>>;
let workspace: string;

before(async () => {
  server = await testDb();
  const [user] = await server.db.insert(users).values({ name: 'مالک', email: 'dashboard@example.com' }).returning();
  const [row] = await server.db.insert(workspaces).values({ name: 'فضا', ownerId: user!.id }).returning();
  workspace = row!.id;
});
after(async () => { await server?.stop(); });

async function newStore(url: string, changes: Partial<typeof stores.$inferInsert> = {}) {
  const [row] = await server.db.insert(stores).values({
    workspaceId: workspace, name: url, url, currency: 'IRT', timezone: 'Asia/Tehran', piiEnabled: true, ...changes,
  }).returning();
  return row!;
}

interface Line { product: number; name: string; total: number; quantity: number }
interface Refund { at: string; total: number; tax?: number; shipping?: number; lines?: { product: number; total: number; quantity: number }[] }
interface Fake {
  id: number; paid: string; lines: Line[]; payment: string; total: number; tax?: number; shipping?: number;
  discount?: number; coupons?: { code: string; discount: number }[]; refunds?: Refund[]; status?: string;
}

async function load(store: typeof stores.$inferSelect, orders: Fake[]) {
  await new SyncService(server.db).apply(store.id, syncBody.parse({
    store: { name: store.name, currency: store.currency, timezone: store.timezone, piiEnabled: true },
    snapshotAt: 1, deleted: [], pending: 0, importTotal: 0, importDone: 0,
    orders: orders.map((order) => ({
      id: order.id, number: String(order.id), status: order.status ?? 'completed', currency: store.currency,
      total: order.total, totalTax: order.tax ?? 0, shippingTotal: order.shipping ?? 0,
      shippingTax: 0, discountTotal: order.discount ?? 0, feeTotal: 0, paymentMethod: order.payment,
      shippingMethod: 'پست', province: 'تهران', city: 'تهران', customerKey: '', customer: null,
      coupons: order.coupons ?? [], createdAt: order.paid, paidAt: order.paid,
      items: order.lines.map((line, index) => ({
        id: index + 1, productId: line.product, variationId: 0, name: line.name, productName: line.name,
        quantity: line.quantity, total: line.total, tax: 0, categories: [], attributes: [], unitCost: 10,
      })),
      refunds: (order.refunds ?? []).map((refund, index) => ({
        id: order.id * 100 + index, createdAt: refund.at, total: refund.total, tax: refund.tax ?? 0, shipping: refund.shipping ?? 0,
        items: (refund.lines ?? []).map((line) => ({
          productId: line.product, variationId: 0, total: line.total, quantity: line.quantity, tax: 0,
        })),
      })),
    })),
  }));
}

const NOW = new Date('2026-12-31T12:00:00+03:30');
const query = (): ReportQuery => ({ preset: 'month', compare: 'previous' });
const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00+03:30`;
const line = (product: number, total: number, quantity = 1): Line => ({ product, name: `کالا ${product}`, total, quantity });

describe('dashboard change explanations', () => {
  it('reconciles every indicator with the report and attaches permitted drill-down', async () => {
    const store = await newStore('dashboard-metrics');
    await load(store, [
      { id: 1, paid: '2026-11-25T10:00:00+03:30', lines: [line(1, 100)], payment: 'gateway-a', total: 115, tax: 5, shipping: 10, discount: 10, coupons: [{ code: 'OLD', discount: 10 }] },
      { id: 2, paid: '2026-11-26T10:00:00+03:30', lines: [line(2, 200, 2)], payment: 'gateway-b', total: 200,
        refunds: [{ at: '2026-11-27T10:00:00+03:30', total: 60, tax: 5, shipping: 5, lines: [{ product: 2, total: 50, quantity: 1 }] }] },
      { id: 3, paid: at(23), lines: [line(1, 300, 3)], payment: 'gateway-a', total: 330, tax: 10, shipping: 20, discount: 30, coupons: [{ code: 'NEW', discount: 30 }] },
      { id: 4, paid: at(24), lines: [line(2, 100)], payment: 'gateway-b', total: 105, tax: 5,
        refunds: [{ at: at(25), total: 40 }] },
      { id: 5, paid: at(25), lines: [line(1, 999)], payment: 'gateway-c', total: 999, status: 'cancelled' },
      { id: 6, paid: at(26), lines: [line(2, 100)], payment: 'gateway-c', total: 105, shipping: 5 },
    ]);
    const reports = new ReportService(server.db);
    const dashboard = new DashboardService(server.db, reports);
    const sight = { catalog: true, lookup: true, amounts: true };
    for (const metric of CHANGE_METRICS) {
      const expected = await reports.report(store, query(), NOW);
      const result = await dashboard.changes([store], query(), metric, NOW, undefined, sight);
      const whole = result.drivers.find((driver) => driver.kind === 'store');
      assert.ok(whole, `${metric}: store driver`);
      assert.equal(whole.current, expected.totals[metric], `${metric}: current`);
      assert.equal(whole.previous, expected.previousTotals[metric], `${metric}: previous`);
      assert.equal(result.metric, metric);
      assert.ok(result.drivers.some((driver) => driver.kind !== 'store'), `${metric}: a relevant driver`);
      for (const driver of result.drivers) {
        for (const order of driver.orders ?? []) {
          assert.equal(order.ref.kind, 'order');
          assert.ok(order.money);
          assert.ok(!('customer' in order));
        }
      }
    }
    const products = await dashboard.changes([store], query(), 'netSales', NOW, undefined, sight);
    assert.equal(products.drivers.filter((driver) => driver.kind === 'product').reduce((sum, driver) => sum + driver.delta, 0),
      products.drivers.find((driver) => driver.kind === 'store')!.delta);
    const coupons = await dashboard.changes([store], query(), 'discount', NOW, undefined, sight);
    assert.equal(coupons.drivers.filter((driver) => driver.kind === 'coupon').reduce((sum, driver) => sum + driver.delta, 0),
      coupons.drivers.find((driver) => driver.kind === 'store')!.delta);
  });

  it('keeps only the six latest drill-down entries without duplicate lines', async () => {
    const store = await newStore('dashboard-drilldown-limit');
    await load(store, Array.from({ length: 10 }, (_, index) => ({
      id: index + 1,
      paid: at(index + 22),
      lines: [line(1, 100), line(1, 50)],
      payment: 'gateway-a',
      total: 150,
    })));
    const dashboard = new DashboardService(server.db, new ReportService(server.db));
    const result = await dashboard.changes([store], query(), 'netSales', NOW, undefined,
      { catalog: true, lookup: true, amounts: true });
    const product = result.drivers.find((driver) => driver.kind === 'product');
    assert.ok(product);
    assert.deepEqual(product.orders?.map((order) => order.id), ['10', '9', '8', '7', '6', '5']);
    assert.equal(new Set(product.orders?.map((order) => order.entry)).size, 6);

    const earlier = await newStore('dashboard-drilldown-previous');
    await load(earlier, Array.from({ length: 10 }, (_, index) => ({
      id: index + 1,
      paid: new Date(Date.UTC(2026, 10, 22 + index, 6, 30)).toISOString(),
      lines: [line(1, 100), line(1, 50)],
      payment: 'gateway-a',
      total: 150,
    })));
    const previousResult = await dashboard.changes([earlier], query(), 'netSales', NOW, undefined,
      { catalog: true, lookup: true, amounts: true });
    const previousProduct = previousResult.drivers.find((driver) => driver.kind === 'product');
    assert.ok(previousProduct);
    assert.deepEqual(previousProduct.orders?.map((order) => order.id), ['10', '9', '8', '7', '6', '5']);
  });

  it('keeps equal product ids in different stores separate and resolves every reference', async () => {
    const first = await newStore('dashboard-store-a');
    const second = await newStore('dashboard-store-b', { currency: 'IRR' });
    await load(first, [
      { id: 1, paid: '2026-11-25T10:00:00+03:30', lines: [line(1, 100)], payment: 'Gateway', total: 100 },
      { id: 2, paid: at(23), lines: [line(1, 300)], payment: 'Gateway', total: 330, discount: 30, coupons: [{ code: 'Sale:1', discount: 30 }] },
    ]);
    await load(second, [
      { id: 1, paid: '2026-11-25T10:00:00+03:30', lines: [line(1, 1000)], payment: 'Gateway', total: 1000 },
      { id: 2, paid: at(23), lines: [line(1, 2000)], payment: 'Gateway', total: 2000 },
    ]);
    const reports = new ReportService(server.db);
    const dashboard = new DashboardService(server.db, reports);
    const sight: Sight = { catalog: true, people: true, amounts: true };
    const dashboardSight = { catalog: true, lookup: true, amounts: true };
    const result = await dashboard.changes([first, second], query(), 'netSales', NOW, undefined, dashboardSight);
    const products = result.drivers.filter((driver) => driver.kind === 'product');
    assert.deepEqual(products.map((driver) => [driver.store, driver.current, driver.previous, driver.ref]).sort((a, b) => Number(a[1]) - Number(b[1])), [
      [second.id, 200, 100, { kind: 'product', store: second.id, id: '1' }],
      [first.id, 300, 100, { kind: 'product', store: first.id, id: '1' }],
    ]);
    assert.equal(products.reduce((sum, driver) => sum + driver.delta, 0), 300);
    const finder = new SearchService(server.db);
    for (const driver of result.drivers) {
      if (driver.ref) {
        const card = await finder.detail(first.id === driver.ref.store ? first : second, driver.ref.kind, driver.ref.id, sight);
        assert.ok(card, `unresolvable ${driver.ref.kind} reference`);
      }
      for (const order of driver.orders ?? []) {
        const store = order.store === first.id ? first : second;
        assert.ok(await finder.detail(store, 'order', order.ref.id, sight), 'unresolvable order reference');
      }
    }
    const coupons = await dashboard.changes([first, second], query(), 'discount', NOW, undefined, dashboardSight);
    const coupon = coupons.drivers.find((driver) => driver.ref?.kind === 'coupon');
    assert.ok(coupon, 'coupon with a colon still has a reference');
    assert.ok(await finder.detail(first, 'coupon', coupon.ref!.id, sight));
  });

  it('keeps unmatched refund lines reconciled without a broken product link', async () => {
    const store = await newStore('dashboard-unmatched-refund');
    await load(store, [{
      id: 1, paid: at(23), lines: [line(1, 100)], payment: 'gateway-a', total: 100,
      refunds: [{ at: at(24), total: 40, lines: [{ product: 999, total: 40, quantity: 1 }] }],
    }]);
    const dashboard = new DashboardService(server.db, new ReportService(server.db));
    const result = await dashboard.changes([store], query(), 'netSales', NOW, undefined,
      { catalog: true, lookup: true, amounts: true });
    const unmatched = result.drivers.find((driver) => driver.key === `${store.id}:product:999`);
    assert.ok(unmatched);
    assert.equal(unmatched.current, -40);
    assert.equal(unmatched.ref, undefined);
    const products = result.drivers.filter((driver) => driver.kind === 'product');
    assert.equal(products.reduce((sum, driver) => sum + driver.delta, 0),
      result.drivers.find((driver) => driver.kind === 'store')!.delta);
  });

  it('keeps a real coupon named other separate from unallocated discount', async () => {
    const store = await newStore('dashboard-coupon-other');
    await load(store, [{
      id: 1, paid: at(23), lines: [line(1, 100)], payment: 'gateway-a', total: 100, discount: 50,
      coupons: [{ code: 'other', discount: 20 }],
    }]);
    const dashboard = new DashboardService(server.db, new ReportService(server.db));
    const result = await dashboard.changes([store], query(), 'discount', NOW, undefined,
      { catalog: true, lookup: false, amounts: true });
    const coupon = result.drivers.find((driver) => driver.ref?.kind === 'coupon');
    const remainder = result.drivers.find((driver) => driver.name === 'تخفیف‌های ثبت‌شده بدون کوپن');
    assert.ok(coupon && remainder);
    assert.notEqual(coupon.key, remainder.key);
    assert.equal(coupon.current, 20);
    assert.equal(remainder.current, 30);
    assert.equal(remainder.ref, undefined);
  });

  it('uses counts and omits money and details when access is restricted', async () => {
    const store = await newStore('dashboard-access');
    await load(store, [
      { id: 1, paid: '2026-11-25T10:00:00+03:30', lines: [line(1, 100)], payment: 'gateway-a', total: 100 },
      { id: 2, paid: at(23), lines: [line(1, 300, 3)], payment: 'gateway-a', total: 300 },
      { id: 3, paid: at(24), lines: [line(2, 100)], payment: 'gateway-b', total: 100 },
    ]);
    const dashboard = new DashboardService(server.db, new ReportService(server.db));
    const hidden = await dashboard.changes([store], query(), 'netSales', NOW, undefined, { catalog: true, lookup: true, amounts: false });
    assert.equal(hidden.metric, 'orders');
    assert.ok(!JSON.stringify(hidden).includes('money'));
    assert.equal(hidden.drivers.find((driver) => driver.kind === 'store')!.current, 2);

    const overview = await dashboard.changes([store], query(), 'total', NOW, undefined, { catalog: false, lookup: false, amounts: true });
    assert.ok(overview.drivers.every((driver) => driver.kind === 'store'));
    assert.ok(overview.drivers.every((driver) => !driver.ref && !driver.orders));

    const catalog = await dashboard.changes([store], query(), 'total', NOW, undefined, { catalog: true, lookup: false, amounts: true });
    assert.ok(catalog.drivers.some((driver) => driver.ref?.kind === 'gateway'));
    assert.ok(catalog.drivers.every((driver) => !driver.orders));
  });

  it('enforces authentication, store scope and redaction at the HTTP boundary', async () => {
    const app = await createApp(loadConfig({}), server.db, { rateLimit: false, log: false });
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const client = () => {
      let cookie = '';
      return async (method: string, path: string, body?: unknown) => {
        const response = await fetch(`${base}/api/${path}`, {
          method, headers: { 'x-ravand': '1', 'content-type': 'application/json', cookie },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
        return { status: response.status, body: await response.json() as any };
      };
    };
    try {
      const owner = client();
      await owner('POST', 'auth/register', { name: 'مالک', email: 'dashboard-http-owner@example.com', password: 'password123' });
      const wid = (await owner('GET', 'auth/me')).body.workspaces[0].id;
      const [store] = await server.db.insert(stores).values({
        workspaceId: wid, name: 'http-store', url: 'http-store', currency: 'IRT', timezone: 'Asia/Tehran', piiEnabled: true,
      }).returning();
      const [otherStore] = await server.db.insert(stores).values({
        workspaceId: wid, name: 'other-store', url: 'other-store', currency: 'IRT', timezone: 'Asia/Tehran', piiEnabled: true,
      }).returning();
      await load(store!, [
        { id: 1, paid: at(23), lines: [line(1, 100)], payment: 'gateway-a', total: 100 },
      ]);
      const path = (id: string) => `workspaces/${wid}/stores/${id}/changes?preset=year&compare=previous&metric=netSales`;
      assert.equal((await client()('GET', path(store!.id))).status, 401);
      const own = await owner('GET', path(store!.id));
      assert.equal(own.status, 200);
      assert.equal(own.body.metric, 'netSales');
      assert.ok(own.body.drivers.length > 0);

      const join = async (email: string, sections: string[]) => {
        const invite = await owner('POST', `workspaces/${wid}/invites`, {
          label: email, sections, allStores: false, storeIds: [store!.id], hideAmounts: true,
        });
        const member = client();
        await member('POST', 'auth/register', { name: 'همکار', email, password: 'password123' });
        assert.ok((await member('POST', 'invites/accept', { token: invite.body.token })).status < 300);
        return member;
      };
      const hidden = await join('dashboard-http-hidden@example.com', ['overview']);
      const redacted = await hidden('GET', path(store!.id));
      assert.equal(redacted.status, 200);
      assert.equal(redacted.body.metric, 'orders');
      assert.ok(!JSON.stringify(redacted.body).includes('"money"'));
      assert.ok(redacted.body.drivers.every((driver: any) => !driver.ref && !driver.orders));
      assert.equal((await hidden('GET', path(otherStore!.id))).status, 404);
      const noOverview = await join('dashboard-http-no-overview@example.com', ['breakdown']);
      assert.equal((await noOverview('GET', path(store!.id))).status, 403);
    } finally {
      await app.close();
    }
  });
});
