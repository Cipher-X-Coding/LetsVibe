import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { stores, users, workspaces } from '../src/db/schema.js';
import { dayNumber, findMonth, isoDay, monthLength, toJalali, weekday, yearBefore } from '../src/reports/jalali.js';
import { compareRange, currentRange, type Preset } from '../src/reports/periods.js';
import { ReportService, type ReportQuery, type ReportStore } from '../src/reports/report.service.js';
import { syncBody } from '../src/sync/payload.js';
import { SyncService } from '../src/sync/sync.service.js';
import { testDb } from './helpers.js';

let server: Awaited<ReturnType<typeof testDb>>;
let workspace: string;

before(async () => {
  server = await testDb();
  const [user] = await server.db.insert(users).values({ name: 'مالک', email: 'o@example.com' }).returning();
  const [row] = await server.db.insert(workspaces).values({ name: 'فضا', ownerId: user!.id }).returning();
  workspace = row!.id;
});
after(async () => { await server?.stop(); });

async function newStore(url: string, changes: Partial<typeof stores.$inferInsert> = {}) {
  const [row] = await server.db.insert(stores)
    .values({ workspaceId: workspace, name: url, url, currency: 'IRT', timezone: 'Asia/Tehran', ...changes }).returning();
  return row!;
}

interface Fake {
  id: number; status?: string; currency?: string; paid: string; items: [price: number, quantity: number][];
  productId?: number; variationId?: number; productName?: string; itemName?: string; customerName?: string;
  shipping?: number; tax?: number; discount?: number;
  refunds?: { at: string; net: number; shipping?: number; tax?: number; quantity?: number }[];
}

function payload(o: Fake) {
  const sales = o.items.reduce((s, [price]) => s + price, 0);
  return {
    id: o.id, number: String(o.id), status: o.status ?? 'completed', currency: o.currency ?? 'IRT',
    total: sales + (o.shipping ?? 0) + (o.tax ?? 0), totalTax: o.tax ?? 0, shippingTotal: o.shipping ?? 0, shippingTax: 0,
    discountTotal: o.discount ?? 0, feeTotal: 0, paymentMethod: '', shippingMethod: '', province: '', city: '',
    customerKey: o.customerName ? `customer-${o.id}` : '',
    customer: o.customerName ? { name: o.customerName, mobile: '', email: '', address: '' } : null,
    coupons: [], createdAt: o.paid, paidAt: o.paid,
    items: o.items.map(([total, quantity], i) => ({
      id: i + 1, productId: o.productId ?? 1, variationId: o.variationId ?? 0,
      name: o.itemName ?? 'کالا', productName: o.productName ?? '', quantity, total, tax: 0, categories: [],
    })),
    refunds: (o.refunds ?? []).map((r, i) => ({
      id: o.id * 100 + i, createdAt: r.at, total: r.net + (r.shipping ?? 0) + (r.tax ?? 0), tax: r.tax ?? 0, shipping: r.shipping ?? 0,
      items: r.quantity ? [{ productId: 1, variationId: 0, quantity: r.quantity, total: r.net, tax: 0 }] : [],
    })),
  };
}

async function load(store: typeof stores.$inferSelect, orders: Fake[]) {
  const sync = new SyncService(server.db);
  for (let i = 0; i < orders.length; i += 100) {
    await sync.apply(store.id, syncBody.parse({
      store: { name: store.name, currency: store.currency, timezone: store.timezone, piiEnabled: store.piiEnabled },
      snapshotAt: 1, orders: orders.slice(i, i + 100).map(payload), deleted: [], pending: 0, importTotal: 0, importDone: 0,
    }));
  }
}

const report = (store: ReportStore, query: Partial<ReportQuery>, now: string) =>
  new ReportService(server.db).report(store, { preset: 'month', compare: 'previous', ...query }, new Date(now));

// 10 Dey 1405 at noon in Tehran.
const NOW = '2026-12-31T12:00:00+03:30';

describe('Jalali calendar', () => {
  const date = (iso: string) => toJalali(dayNumber(iso));
  it('handles Nowruz, leap years and month boundaries', () => {
    assert.deepEqual(date('2025-03-20'), { year: 1403, month: 12, day: 30 });
    assert.deepEqual(date('2025-03-21'), { year: 1404, month: 1, day: 1 });
    assert.deepEqual(date('2026-03-20'), { year: 1404, month: 12, day: 29 });
    assert.equal(isoDay(findMonth(1403, 1)), '2024-03-20');
    assert.equal(isoDay(findMonth(1405, 0)), isoDay(findMonth(1404, 12)));
    assert.equal(monthLength(findMonth(1403, 12)), 30);
    assert.equal(monthLength(findMonth(1404, 12)), 29);
    assert.equal(isoDay(yearBefore(dayNumber('2025-03-20'))), '2024-03-19', '30 Esfand falls back to 29 Esfand');
    assert.equal(weekday(dayNumber('2026-12-26')), 0, 'Saturday');
  });

  it('compares a running period with the same number of days, up to the same time', () => {
    const now = { day: dayNumber('2026-12-31'), second: 3600 };
    const ranges = (preset: Preset) => {
      const range = currentRange(preset, now);
      const before = compareRange(preset, 'previous', range, now);
      return [isoDay(range.from.day), isoDay(before.from.day), isoDay(before.to.day), before.to.second];
    };
    // 1..10 Dey against 1..10 Azar.
    assert.deepEqual(ranges('month'), ['2026-12-22', '2026-11-22', '2026-12-01', 3600]);
    // All of Azar against all of Aban.
    assert.deepEqual(ranges('lastMonth'), ['2026-11-22', '2026-10-23', '2026-11-22', 0]);
    assert.deepEqual(ranges('7d'), ['2026-12-25', '2026-12-18', '2026-12-24', 3600]);
    assert.deepEqual(ranges('today'), ['2026-12-31', '2026-12-30', '2026-12-30', 3600]);
    assert.deepEqual(ranges('yesterday'), ['2026-12-30', '2026-12-29', '2026-12-30', 0]);
    // Shahrivar 31 against all of Mordad (31 days); Mehr 30 against 30 days of Shahrivar.
    const esfand = { day: findMonth(1405, 1) + 30, second: 10 };
    const clipped = compareRange('month', 'previous', currentRange('month', esfand), esfand);
    assert.equal(clipped.to.day, findMonth(1405, 1), 'a shorter month before is taken whole');
    assert.equal(clipped.to.second, 0);
  });
});

describe('report numbers', () => {
  it('matches a hand calculation', async () => {
    const store = await newStore('hand');
    await load(store, [
      // 1 Dey: two lines, shipping, tax and a discount.
      { id: 1, paid: '2026-12-22T00:00:00+03:30', items: [[100_000, 1], [200_000, 2]], shipping: 30_000, tax: 27_000, discount: 10_000 },
      // Fully refunded: stays a sale; the refund comes off on its own day.
      { id: 2, status: 'refunded', paid: '2026-12-23T10:00:00+03:30', items: [[50_000, 1]], refunds: [{ at: '2026-12-25T10:00:00+03:30', net: 50_000, quantity: 1 }] },
      // Rial order in a Toman store.
      { id: 3, currency: 'IRR', paid: '2026-12-24T10:00:00+03:30', items: [[1_000_000, 1]] },
      // Not a sale, and the last minute of Azar.
      { id: 4, status: 'cancelled', paid: '2026-12-24T10:00:00+03:30', items: [[999, 1]] },
      { id: 5, paid: '2026-12-21T23:59:59+03:30', items: [[70_000, 1]], refunds: [{ at: '2026-12-26T10:00:00+03:30', net: 20_000, shipping: 5_000, tax: 1_000 }] },
      // Dollars are reported separately.
      { id: 6, currency: 'USD', paid: '2026-12-24T10:00:00+03:30', items: [[12.5, 1]] },
    ]);
    const data = await report(store, {}, NOW);
    assert.deepEqual(data.totals, {
      netSales: 450_000 - 70_000, total: 507_000 - 76_000, orders: 3, averageOrder: 150_000, items: 4,
      discount: 10_000, refunds: 76_000, tax: 26_000, shipping: 25_000,
    });
    assert.deepEqual(data.period, { from: '2026-12-22', to: '2026-12-31' });
    assert.deepEqual(data.comparedPeriod, { from: '2026-11-22', to: '2026-12-01' });
    assert.equal(data.series.length, 10);
    assert.equal(data.series[0]!.netSales, 300_000);
    assert.equal(data.series[3]!.netSales, -50_000);
    assert.deepEqual(data.currencies.sort(), ['IR', 'USD']);
    assert.equal((await report(store, { currency: 'USD' }, NOW)).totals.netSales, 12.5);
    assert.equal((await report({ ...store, displayUnit: 'IRR' }, {}, NOW)).totals.netSales, 3_800_000);
    assert.equal((await report({ ...store, saleStatuses: ['cancelled'] }, {}, NOW)).totals.orders, 2);
    // Azar holds only order 5, whose refund happened in Dey.
    const azar = await report(store, { preset: 'lastMonth' }, NOW);
    assert.equal(azar.totals.netSales, 70_000);
    assert.equal(azar.totals.refunds, 0);
  });

  it('follows the store timezone, also when WordPress sends an offset', async () => {
    for (const timezone of ['Asia/Tehran', '+03:30']) {
      const store = await newStore(`tz ${timezone}`, { timezone });
      await load(store, [{ id: 1, paid: '2026-12-30T20:45:00Z', items: [[1000, 1]] }]);
      const today = await report(store, { preset: 'today' }, NOW);
      assert.equal(today.totals.orders, 1, timezone);
      assert.equal(today.series[0]!.netSales, 1000, `${timezone}: 00:15 local`);
    }
  });

  it('uses UTC and negative fixed offsets at the day boundary', async () => {
    const paid = '2026-12-30T20:45:00Z';
    for (const [timezone, day] of [
      ['UTC', '2026-12-30'], ['-05:00', '2026-12-30'], ['+03:30', '2026-12-31'],
      ['-0500', '2026-12-30'], ['+0330', '2026-12-31'],
      ['Asia/Tehran', '2026-12-31'], ['America/New_York', '2026-12-30'],
    ] as const) {
      const store = await newStore(`report boundary ${timezone}`, { timezone });
      await load(store, [{ id: 1, paid, items: [[1000, 1]] }]);
      const today = await report(store, { preset: 'custom', from: day, to: day }, NOW);
      assert.equal(today.totals.orders, 1, timezone);
      assert.equal(today.series.reduce((sum, point) => sum + point.netSales, 0), 1000, timezone);
    }
  });

  it('equals an independent calculation on many random orders', async () => {
    const store = await newStore('random');
    let seed = 42;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const start = Date.parse('2025-01-01T00:00:00Z');
    const moment = (from: number) => new Date(from + random(730) * 86_400_000 + random(86_400) * 1000).toISOString();
    const orders: Fake[] = Array.from({ length: 800 }, (_, i) => {
      const paid = moment(start);
      const price = 1000 * (1 + random(900));
      return {
        id: i + 1, paid, status: ['completed', 'processing', 'cancelled', 'refunded'][random(4)]!,
        currency: random(3) === 0 ? 'IRR' : 'IRT', items: [[price, 1 + random(3)]], shipping: random(2) * 500, tax: random(2) * 90,
        refunds: random(5) === 0 ? [{ at: moment(Date.parse(paid)), net: 1000, quantity: 1 }] : [],
      };
    });
    await load(store, orders);

    const local = (iso: string) => Date.parse(iso) + 3.5 * 3_600_000;
    for (const [preset, from, to] of [['year'], ['month'], ['30d'], ['lastMonth'], ['custom', '2025-03-01', '2026-02-15']] as const) {
      const data = await report(store, { preset, from, to }, NOW);
      const inside = (iso: string) => {
        const day = new Date(local(iso)).toISOString().slice(0, 10);
        return day >= data.period.from && day <= data.period.to;
      };
      let sales = 0; let refunded = 0; let total = 0; let count = 0; let gross = 0;
      for (const o of orders) {
        if (o.status === 'cancelled') continue;
        const rial = o.currency === 'IRT' ? 10 : 1;
        if (inside(o.paid)) {
          count++;
          sales += o.items[0]![0] * rial;
          gross += (o.items[0]![0] + o.shipping! + o.tax!) * rial;
        }
        for (const r of o.refunds!) if (inside(r.at)) { refunded += r.net * rial; total += r.net * rial; }
      }
      const round = (rialAmount: number) => Math.round(rialAmount / 10 * 100) / 100;
      assert.ok(count > 0, preset);
      assert.equal(data.totals.orders, count, preset);
      assert.equal(data.totals.netSales, round(sales - refunded), preset);
      assert.equal(data.totals.total, round(gross - total), preset);
      assert.equal(data.series.reduce((s, p) => s + p.orders, 0), count, `${preset}: chart adds up`);
    }
  });
});

describe('chart bucket items', () => {
  it('returns the product and variation in the same local-time bucket as the report', async () => {
    const store = await newStore('bucket items');
    await load(store, [
      { id: 90, paid: '2026-12-31T10:15:00+03:30', productId: 42, variationId: 7, productName: 'تیشرت', itemName: 'تیشرت - مشکی', items: [[1000, 2]] },
      { id: 91, paid: '2026-12-31T11:15:00+03:30', productId: 42, variationId: 8, productName: 'تیشرت', itemName: 'تیشرت - سفید', items: [[2000, 1]] },
      { id: 92, paid: '2026-12-31T09:15:00+03:30', productId: 43, variationId: 9, itemName: 'کیف - قرمز', items: [[500, 1]] },
    ]);
    const service = new ReportService(server.db);
    const query = { preset: 'today', compare: 'previous', unit: 'hour' } as const;
    const ten = await service.bucketItems(store, query, new Date(NOW), undefined, 10);
    assert.equal(ten.length, 1);
    assert.deepEqual({
      product: ten[0]!.product, variation: ten[0]!.variation, quantity: ten[0]!.quantity,
      amount: ten[0]!.amount, productId: ten[0]!.productId, variationId: ten[0]!.variationId,
    }, { product: 'تیشرت', variation: 'تیشرت - مشکی', quantity: 2, amount: 1000, productId: '42', variationId: '7' });
    const eleven = await service.bucketItems(store, query, new Date(NOW), undefined, 11);
    assert.deepEqual(eleven.map((item) => item.variation), ['تیشرت - سفید']);
    const legacy = await service.bucketItems(store, query, new Date(NOW), undefined, 9);
    assert.deepEqual(legacy.map((item) => [item.product, item.variation]), [['کیف', 'کیف - قرمز']]);
    assert.deepEqual(await service.bucketItems(store, query, new Date(NOW), undefined, 8), []);
  });

  it('keeps each order separate and only returns a permitted customer name', async () => {
    const store = await newStore('bucket orders', { piiEnabled: true });
    await load(store, [
      { id: 100, paid: '2026-12-31T10:15:00+03:30', productId: 42, variationId: 7, productName: 'تیشرت', itemName: 'تیشرت - مشکی', customerName: 'سارا', items: [[1000, 1]] },
      { id: 101, paid: '2026-12-31T10:45:00+03:30', productId: 42, variationId: 7, productName: 'تیشرت', itemName: 'تیشرت - مشکی', customerName: 'علی', items: [[2000, 1]] },
    ]);
    const service = new ReportService(server.db);
    const query = { preset: 'today', compare: 'previous', unit: 'hour' } as const;
    const orders = await service.bucketOrders(store, query, new Date(NOW), undefined, 10, true);
    assert.deepEqual(orders.map((order) => [order.product, order.customerName, order.at, order.timeZone]), [
      ['تیشرت - مشکی', 'علی', '2026-12-31T07:15:00.000Z', 'Asia/Tehran'],
      ['تیشرت - مشکی', 'سارا', '2026-12-31T06:45:00.000Z', 'Asia/Tehran'],
    ]);
    const withoutLookup = await service.bucketOrders(store, query, new Date(NOW), undefined, 10, false);
    assert.ok(withoutLookup.every((order) => order.customerName === null));

    const privateStore = await newStore('private bucket orders', { piiEnabled: true });
    await load(privateStore, [{ id: 102, paid: '2026-12-31T10:20:00+03:30', customerName: 'مخفی', items: [[1000, 1]] }]);
    // Simulate PII being switched off without relying on sync's erasure.
    await server.db.update(stores).set({ piiEnabled: false }).where(eq(stores.id, privateStore.id));
    const privateOrders = await service.bucketOrders({ ...privateStore, piiEnabled: false }, query, new Date(NOW), undefined, 10, true);
    assert.equal(privateOrders.length, 1);
    assert.equal(privateOrders[0]!.customerName, null);
  });

  it('keeps bucket indexes, ranges and currency conversion aligned across stores', async () => {
    const tehran = await newStore('bucket tehran', { timezone: 'Asia/Tehran' });
    const utc = await newStore('bucket utc', { timezone: 'UTC', currency: 'IRR' });
    await load(tehran, [
      { id: 1, paid: '2026-12-30T20:45:00Z', items: [[1000, 2]] },
      // This is already the next Tehran day, outside the custom range.
      { id: 2, paid: '2026-12-31T20:45:00Z', items: [[999, 9]] },
    ]);
    await load(utc, [
      { id: 1, paid: '2026-12-30T20:45:00Z', currency: 'IRR', items: [[1_000_000, 1]] },
      { id: 2, paid: '2026-12-31T20:45:00Z', currency: 'IRR', items: [[2_000_000, 3]] },
      { id: 3, paid: '2026-12-29T20:45:00Z', currency: 'IRR', items: [[500_000, 4]] },
    ]);
    const query = { preset: 'custom', from: '2026-12-30', to: '2026-12-31', compare: 'previous', unit: 'day' } as const;
    const clock = new Date('2026-12-31T12:00:00Z');
    const service = new ReportService(server.db);
    const data = await service.report([tehran, utc], query, clock, 'IRT');
    assert.equal(data.series.length, 2);
    for (let index = 0; index < data.series.length; index++) {
      const items = await service.bucketItems([tehran, utc], query, clock, 'IRT', index);
      const point = data.series[index]!;
      assert.equal(items.reduce((sum, item) => sum + item.quantity, 0), point.items, `pieces in bucket ${index}`);
      assert.equal(Math.round(items.reduce((sum, item) => sum + item.amount, 0) * 100) / 100, point.netSales, `money in bucket ${index}`);
    }
  });
});

describe('live store display', () => {
  it('returns recent sales newest first with independently gated details', async () => {
    const store = await newStore('live display', { piiEnabled: true });
    await load(store, [
      { id: 200, paid: '2026-12-31T09:15:00+03:30', itemName: 'کیف', customerName: 'سارا', items: [[500, 1]] },
      { id: 201, paid: '2026-12-31T10:15:00+03:30', itemName: 'تیشرت - مشکی', customerName: 'علی', items: [[1000, 2]] },
      { id: 202, paid: '2026-12-31T11:15:00+03:30', status: 'cancelled', itemName: 'نامرئی', items: [[999, 1]] },
      { id: 203, paid: '2026-12-29T10:15:00+03:30', itemName: 'قدیمی', items: [[100, 1]] },
    ]);
    const service = new ReportService(server.db);
    const clock = new Date(NOW);
    const orders = await service.recentOrders(store, clock, { catalog: true, people: true, amounts: true, limit: 10 });
    assert.deepEqual(orders.map((order) => [order.number, order.products, order.customerName, order.amount]), [
      ['201', ['تیشرت - مشکی'], 'علی', 1000],
      ['200', ['کیف'], 'سارا', 500],
    ]);
    assert.equal(orders[0]!.timeZone, 'Asia/Tehran');
    assert.ok(orders.every((order) => order.at <= clock.toISOString()));

    const countsOnly = await service.recentOrders(store, clock, { catalog: false, people: true, amounts: false, limit: 10 });
    assert.equal(countsOnly.length, 2);
    assert.ok(countsOnly.every((order) => !('amount' in order) && order.products.length === 0));
    assert.deepEqual(await service.recentOrders(store, clock, { catalog: true, people: false, amounts: true }), []);
    assert.equal((await service.recentOrders(store, clock, { catalog: true, people: true, amounts: true, limit: 1 })).length, 1);

    const privateStore = await newStore('private live display', { piiEnabled: true });
    await load(privateStore, [{ id: 204, paid: '2026-12-31T10:15:00+03:30', customerName: 'مخفی', items: [[1000, 1]] }]);
    await server.db.update(stores).set({ piiEnabled: false }).where(eq(stores.id, privateStore.id));
    const privateOrders = await service.recentOrders({ ...privateStore, piiEnabled: false }, clock,
      { catalog: true, people: true, amounts: true });
    assert.equal(privateOrders[0]!.customerName, null);
  });
});

describe('report access', () => {
  it('requires the overview section and a visible store, and only the owner changes settings', async () => {
    const app = await createApp(loadConfig({}), server.db, { rateLimit: false, log: false });
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const client = () => {
      let cookie = '';
      return async (method: string, path: string, body?: unknown) => {
        const res = await fetch(`${base}/api/${path}`, {
          method, headers: { 'x-ravand': '1', 'content-type': 'application/json', cookie },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
        return { status: res.status, body: await res.json() as any };
      };
    };
    try {
      const owner = client();
      await owner('POST', 'auth/register', { name: 'مالک', email: 'boss@example.com', password: 'password123' });
      const wid = (await owner('GET', 'auth/me')).body.workspaces[0].id;
      const [a, b] = await server.db.insert(stores).values(['a', 'b'].map((url) => ({ workspaceId: wid, name: url, url }))).returning();
      const [orderStore] = await server.db.insert(stores).values({
        workspaceId: wid, name: 'orders', url: 'orders', timezone: 'Asia/Tehran', piiEnabled: true,
      }).returning();
      await load(orderStore!, [{
        id: 500, paid: '2026-12-31T10:15:00+03:30', productId: 42, variationId: 7,
        productName: 'تیشرت', itemName: 'تیشرت - مشکی', customerName: 'سارا', items: [[1000, 1]],
      }]);
      const [liveStore] = await server.db.insert(stores).values({
        workspaceId: wid, name: 'live', url: 'live', timezone: 'Asia/Tehran', piiEnabled: true,
      }).returning();
      await load(liveStore!, [{
        id: 501, paid: new Date().toISOString(), productId: 42, variationId: 7,
        productName: 'تیشرت', itemName: 'تیشرت - مشکی', customerName: 'سارا', items: [[1000, 1]],
      }]);
      const path = (id: string, what = 'report') => `workspaces/${wid}/stores/${id}/${what}`;

      const join = async (email: string, sections: string[], storeIds = [a!.id], hideAmounts = false) => {
        const { token } = (await owner('POST', `workspaces/${wid}/invites`,
          { label: email, sections, allStores: false, storeIds, hideAmounts })).body;
        const member = client();
        await member('POST', 'auth/register', { name: 'همکار', email, password: 'password123' });
        assert.ok((await member('POST', 'invites/accept', { token })).status < 300);
        return member;
      };
      const viewer = await join('v@example.com', ['overview']);
      const other = await join('x@example.com', ['export']);

      assert.equal((await owner('GET', path(a!.id))).status, 200);
      assert.equal((await viewer('GET', path(a!.id))).status, 200);
      const bucketPath = `${path(a!.id, 'report/items')}?preset=today&bucket=0`;
      assert.equal((await viewer('GET', bucketPath)).status, 200);
      assert.deepEqual((await viewer('GET', bucketPath)).body, { catalog: false, items: [] });
      assert.equal((await owner('GET', bucketPath)).status, 200);
      const orderPath = `${path(a!.id, 'report/orders')}?preset=today&bucket=0`;
      assert.deepEqual((await viewer('GET', orderPath)).body, { catalog: false, orders: [] });
      assert.equal((await owner('GET', orderPath)).status, 200);
      const detailedPath = `${path(orderStore!.id, 'report/orders')}?preset=custom&from=2026-12-31&to=2026-12-31&unit=hour&bucket=10`;
      const detailed = await owner('GET', detailedPath);
      assert.equal(detailed.status, 200);
      assert.deepEqual(detailed.body.orders.map((order: any) => [order.product, order.customerName, order.at, order.timeZone]), [
        ['تیشرت - مشکی', 'سارا', '2026-12-31T06:45:00.000Z', 'Asia/Tehran'],
      ]);
      const displayPath = path(liveStore!.id, 'display/orders');
      const display = await owner('GET', `${displayPath}?limit=1`);
      assert.equal(display.status, 200);
      assert.equal(display.body.lookup, true);
      assert.equal(display.body.catalog, true);
      assert.equal(display.body.orders.length, 1);
      assert.equal(display.body.orders[0].number, '501');
      assert.deepEqual(display.body.orders[0].products, ['تیشرت - مشکی']);
      assert.deepEqual((await viewer('GET', path(a!.id, 'display/orders'))).body,
        { orders: [], lookup: false, catalog: false, amounts: false });
      const lookupViewer = await join('display@example.com', ['overview', 'lookup', 'breakdown'], [liveStore!.id]);
      const permitted = await lookupViewer('GET', displayPath);
      assert.equal(permitted.status, 200);
      assert.equal(permitted.body.orders[0].customerName, 'سارا');
      const countsViewer = await join('counts@example.com', ['overview', 'lookup', 'breakdown'], [liveStore!.id], true);
      const counts = await countsViewer('GET', displayPath);
      assert.equal(counts.status, 200);
      assert.equal(counts.body.amounts, false);
      assert.ok(!('amount' in counts.body.orders[0]));
      assert.equal((await other('GET', path(a!.id, 'display/orders'))).status, 403);
      assert.equal((await owner('GET', path(a!.id, 'report/orders'))).status, 400);
      assert.equal((await owner('GET', path(a!.id, 'report/items'))).status, 400);
      assert.equal((await viewer('GET', path(b!.id))).status, 404);
      assert.equal((await other('GET', path(a!.id))).status, 403);
      assert.equal((await client()('GET', path(a!.id))).status, 401);
      assert.equal((await viewer('GET', path(a!.id, 'settings'))).status, 403);
      assert.equal((await viewer('PATCH', path(a!.id, 'settings'), { saleStatuses: ['completed'], displayUnit: null })).status, 403);
      assert.equal((await owner('PATCH', path(a!.id, 'settings'), { saleStatuses: [], displayUnit: null })).status, 400);
      assert.equal((await owner('PATCH', path(a!.id, 'settings'), { saleStatuses: ['completed'], displayUnit: 'IRR' })).status, 200);
      assert.equal((await owner('GET', path(a!.id))).body.shownCurrency, 'IRR');
      assert.equal((await owner('GET', `${path(a!.id)}?preset=custom&from=2026-02-01&to=2026-01-01`)).status, 400);
    } finally {
      await app.close();
    }
  });
});
