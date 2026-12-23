import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { stores, users, workspaces } from '../src/db/schema.js';
import { BreakdownService, type Dimension } from '../src/reports/breakdown.service.js';
import { dayNumber, isoDay } from '../src/reports/jalali.js';
import { OCCASIONS, occurrences } from '../src/reports/occasions.js';
import { redactBreakdown } from '../src/reports/redact.js';
import { ReportService, type ReportQuery } from '../src/reports/report.service.js';
import { TimeService } from '../src/reports/time.service.js';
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

type Line = { product: number; variation?: number; name: string; parent?: string; total: number; quantity: number; categories?: string[]; attributes?: Record<string, string> };
interface Fake {
  id: number; paid: string; lines: Line[]; province?: string; city?: string; payment?: string; shipping?: number;
  coupons?: { code: string; discount: number }[];
  refunds?: { at: string; net: number; lines?: { product: number; variation?: number; total: number; quantity: number }[] }[];
}

async function load(store: typeof stores.$inferSelect, orders: Fake[]) {
  const sync = new SyncService(server.db);
  for (let i = 0; i < orders.length; i += 100) {
    await sync.apply(store.id, syncBody.parse({
      store: { name: store.name, currency: store.currency, timezone: store.timezone, piiEnabled: false },
      snapshotAt: 1, deleted: [], pending: 0, importTotal: 0, importDone: 0,
      orders: orders.slice(i, i + 100).map((o) => ({
        id: o.id, number: String(o.id), status: 'completed', currency: store.currency,
        total: o.lines.reduce((s, l) => s + l.total, 0) + (o.shipping ?? 0), totalTax: 0, shippingTotal: o.shipping ?? 0,
        shippingTax: 0, discountTotal: 0, feeTotal: 0, paymentMethod: o.payment ?? 'درگاه', shippingMethod: 'پست',
        province: o.province ?? 'تهران', city: o.city ?? 'تهران', customerKey: '', customer: null,
        coupons: o.coupons ?? [], createdAt: o.paid, paidAt: o.paid,
        items: o.lines.map((l, j) => ({
          id: j + 1, productId: l.product, variationId: l.variation ?? 0, name: l.name, productName: l.parent ?? '',
          quantity: l.quantity, total: l.total, tax: 0, categories: (l.categories ?? []).map((name, k) => ({ id: k + 1, name })),
          attributes: Object.entries(l.attributes ?? {}).map(([name, value]) => ({ name, value })),
        })),
        refunds: (o.refunds ?? []).map((r, j) => ({
          id: o.id * 100 + j, createdAt: r.at, total: r.net, tax: 0, shipping: 0,
          items: (r.lines ?? []).map((l) => ({ productId: l.product, variationId: l.variation ?? 0, total: l.total, quantity: l.quantity, tax: 0 })),
        })),
      })),
    }));
  }
}

// 10 Dey 1405 at noon in Tehran.
const NOW = new Date('2026-12-31T12:00:00+03:30');
const query = (changes: Partial<ReportQuery> = {}): ReportQuery => ({ preset: 'month', compare: 'previous', ...changes });
const services = () => {
  const report = new ReportService(server.db);
  return { report, breakdown: new BreakdownService(server.db, report), time: new TimeService(server.db, report) };
};
const at = (day: number, hour = 10) => `2026-12-${day}T${String(hour).padStart(2, '0')}:00:00+03:30`;

describe('breakdowns', () => {
  it('adds gateways up under the owner\'s groups, with pieces of goods', async () => {
    const groups = [{ name: 'آنلاین', gateways: ['زرین پال', 'سامان'] }];
    const store = await newStore('groups', { paymentGroups: groups });
    const other = await newStore('groups-other');
    const mug = (quantity: number): Line => ({ product: 2, name: 'ماگ', total: 10 * quantity, quantity });
    await load(store, [
      // The half-space does not make another gateway.
      { id: 1, paid: at(23), lines: [mug(2)], payment: 'زرین\u200cپال' },
      { id: 2, paid: at(23), lines: [mug(3)], payment: 'سامان',
        refunds: [{ at: at(24), net: 10, lines: [{ product: 2, total: 10, quantity: 1 }] }] },
      { id: 3, paid: at(23), lines: [mug(1)], payment: 'نقدی' },
    ]);
    await load(other, [{ id: 1, paid: at(23), lines: [mug(5)], payment: 'سامان' }]);
    const table = async (list: (typeof store)[]) => (await services().breakdown.breakdown(list, 'payment', query(), NOW))
      .rows.map((r) => [r.name, r.amount, r.quantity, r.items, r.children?.map((c) => [c.name, c.items])]);
    assert.deepEqual(await table([store]), [
      ['آنلاین', 40, 2, 4, [['زرین\u200cپال', 2], ['سامان', 2]]],
      ['نقدی', 10, 1, 1, undefined],
    ]);
    // Each product's pieces per group, refunds taken off; ungrouped pieces are apart.
    const products = async (list: (typeof store)[]) => {
      const data = await services().breakdown.breakdown(list, 'product', query(), NOW);
      return [data.groups, data.rows.map((r) => [r.quantity, r.groups])];
    };
    assert.deepEqual(await products([store]), [['آنلاین', 'بدون دسته'], [[5, [4, 1]]]]);
    assert.deepEqual((await products([other]))[0], []);
    assert.deepEqual((await products([store, other]))[1], [[5, [4, 1]], [5, [0, 5]]]);

    // A store without groups keeps its gateway on its own.
    assert.deepEqual((await table([store, other])).map((r) => r.slice(0, 4)),
      [['سامان', 50, 1, 5], ['آنلاین', 40, 2, 4], ['نقدی', 10, 1, 1]]);
  });

  it('matches a hand calculation in every dimension', async () => {
    const store = await newStore('hand');
    const red: Line = { product: 1, variation: 11, name: 'تیشرت - قرمز', parent: 'تیشرت', total: 100, quantity: 1, categories: ['پوشاک', 'تابستانه'] };
    const blue: Line = { ...red, variation: 12, name: 'تیشرت - آبی', total: 300, quantity: 3 };
    const mug: Line = { product: 2, name: 'ماگ', parent: 'ماگ', total: 50, quantity: 1 };
    await load(store, [
      // Before the month: the comparison period.
      { id: 1, paid: '2026-11-25T10:00:00+03:30', lines: [{ ...mug, total: 20 }] },
      { id: 2, paid: at(23, 9), lines: [red, blue], city: 'كرج', province: 'البرز', coupons: [{ code: 'YALDA', discount: 40 }], shipping: 7 },
      { id: 3, paid: at(24, 9), lines: [mug], city: 'کرج', province: 'البرز', payment: 'کیف پول',
        refunds: [{ at: at(25), net: 10 }] },
      { id: 4, paid: at(24, 22), lines: [{ ...blue, total: 100, quantity: 1 }],
        refunds: [{ at: at(26), net: 100, lines: [{ product: 1, variation: 12, total: 100, quantity: 1 }] }] },
    ]);
    const run = (by: Dimension) => services().breakdown.breakdown([store], by, query(), NOW);
    const table = async (by: Dimension) => (await run(by)).rows.map((r) => [r.name, r.amount, r.quantity]);

    const products = await run('product');
    assert.deepEqual(products.rows.map((r) => [r.name, r.amount, r.quantity]), [['تیشرت', 400, 4], ['ماگ', 50, 1]]);
    assert.deepEqual(products.rows[0]!.children!.map((r) => [r.name, r.amount, r.quantity]), [['تیشرت - آبی', 300, 3], ['تیشرت - قرمز', 100, 1]]);
    assert.equal(products.rows[1]!.children, undefined);
    assert.equal(products.rows[1]!.previousAmount, 20);
    assert.equal(products.unallocatedRefunds, 10, 'a bare amount refund is reported apart');
    const totals = (await services().report.report(store, query(), NOW)).totals;
    assert.equal(products.rows.reduce((s, r) => s + r.amount, 0) - products.unallocatedRefunds, totals.netSales);

    // Both categories count the shirts in full; shares are of all product sales (440).
    assert.deepEqual(await table('category'), [['پوشاک', 400, 4], ['تابستانه', 400, 4], ['بدون دسته', 50, 1]]);
    assert.equal((await run('category')).rows[0]!.share, 90.9);
    // Arabic and Persian spellings of one city are one row.
    assert.deepEqual(await table('city'), [['کرج (البرز)', 440, 2], ['تهران (تهران)', 0, 1]]);
    assert.deepEqual(await table('province'), [['البرز', 440, 2], ['تهران', 0, 1]]);
    // Gateways are about money received, shipping included.
    assert.deepEqual(await table('payment'), [['درگاه', 407, 2], ['کیف پول', 40, 1]]);
    assert.equal((await run('shipping')).rows[0]!.amount, totals.total);
    const coupons = await run('coupon');
    assert.deepEqual(coupons.rows.map((r) => [r.name, r.amount, r.quantity, r.sales, r.share]), [['yalda', 40, 1, 400, 100]]);
  });

  it('adds up to the dashboard on random orders, also across two stores', async () => {
    const toman = await newStore('toman');
    const rial = await newStore('rial', { currency: 'IRR' });
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (const [store, factor] of [[toman, 1], [rial, 10]] as const) {
      await load(store, Array.from({ length: 300 }, (_, i) => {
        const day = new Date(Date.parse('2026-10-01T08:00:00Z') + random(91) * 86_400_000).toISOString();
        const total = (1 + random(500)) * 1000 * factor;
        return {
          id: i + 1, paid: day, province: ['تهران', 'فارس', 'گیلان'][random(3)], payment: ['a', 'b'][random(2)], shipping: random(3) * 500 * factor,
          lines: [{ product: 1 + random(5), name: 'کالا', total, quantity: 1, categories: ['x'] }],
          refunds: random(6) === 0 ? [{ at: day, net: 100 * factor }] : [],
        };
      }));
    }
    const list = [toman, rial];
    const dashboard = await services().report.report(list, query({ preset: 'year' }), NOW);
    assert.equal(dashboard.totals.orders, 600);
    assert.equal(dashboard.stores.reduce((s, x) => s + x.totals.netSales, 0), dashboard.totals.netSales);
    assert.equal((await services().report.report(list, query({ preset: 'year' }), NOW, 'IRR')).totals.netSales, dashboard.totals.netSales * 10);
    const run = (by: Dimension) => services().breakdown.breakdown(list, by, query({ preset: 'year' }), NOW);
    const sum = async (by: Dimension) => {
      const result = await run(by);
      return Math.round((result.rows.reduce((s, r) => s + r.amount, 0)) * 100) / 100;
    };
    assert.equal(await sum('province'), dashboard.totals.netSales);
    assert.equal(await sum('city'), dashboard.totals.netSales);
    assert.equal(await sum('payment'), dashboard.totals.total);
    assert.equal(await sum('shipping'), dashboard.totals.total);
    const products = await run('product');
    assert.equal(await sum('product') - products.unallocatedRefunds, dashboard.totals.netSales);
    assert.equal(products.rows.length, 10, 'the same product id in two stores is two products');

    const heat = await services().time.heatmap(list, query({ preset: 'year' }), NOW);
    assert.equal(heat.cells.flat().reduce((s, c) => s + c.orders, 0), 600);
  });
});

describe('gateways inside a group', () => {
  it('splits each product\'s pieces between them, refunds taken off', async () => {
    const store = await newStore('https://split.example', { paymentGroups: [{ name: 'آنلاین', gateways: ['ترب پی', 'اسنپ پی'] }] });
    const bag = (quantity: number) => [{ product: 1, name: 'کیف', total: quantity * 100, quantity }];
    await load(store, [
      { id: 1, paid: at(22), payment: 'ترب پی', lines: bag(3), refunds: [{ at: at(23), net: 100, lines: [{ product: 1, total: 100, quantity: 1 }] }] },
      { id: 2, paid: at(24), payment: 'اسنپ پی', lines: bag(5) },
      { id: 3, paid: at(25), payment: 'کارت', lines: bag(1) },
    ]);
    const result = await services().breakdown.breakdown([store], 'product', query(), NOW);
    assert.deepEqual(result.groups, ['آنلاین', 'بدون دسته']);
    assert.deepEqual(result.rows[0]!.gateways, [
      [{ name: 'اسنپ پی', quantity: 5, amount: 500 }, { name: 'ترب پی', quantity: 2, amount: 200 }],
      [{ name: 'کارت', quantity: 1, amount: 100 }],
    ]);
    assert.ok(!JSON.stringify(redactBreakdown(result)).includes('amount'));
  });
});

describe('colours and sizes', () => {
  it('adds each value up across products, takes refunds off, and hides money when asked', async () => {
    const store = await newStore('https://options.example');
    const line = (product: number, variation: number, total: number, quantity: number, attributes?: Record<string, string>): Line =>
      ({ product, variation, name: 'کالا', total, quantity, attributes });
    await load(store, [
      {
        id: 1, paid: at(22), lines: [line(1, 11, 300, 3, { رنگ: 'مشکی', سایز: 'L' }), line(2, 21, 100, 1, { رنگ: 'مشكي' }), line(3, 0, 999, 1)],
        refunds: [{ at: at(23), net: 100, lines: [{ product: 1, variation: 11, total: 100, quantity: 1 }] }],
      },
      { id: 2, paid: at(24), lines: [line(1, 12, 100, 2, { رنگ: 'قرمز', سایز: 'L' })] },
    ]);
    const result = await services().breakdown.breakdown([store], 'attribute', query(), NOW);
    const shown = result.rows.map((r) => [r.name, r.children!.map((c) => [c.name, c.quantity, c.amount, c.share])]);
    assert.deepEqual(shown, [
      ['رنگ', [['مشکی', 3, 300, 75], ['قرمز', 2, 100, 25]]],
      ['سایز', [['L', 4, 300, 100]]],
    ]);
    assert.equal(result.unallocatedRefunds, 0);
    const hidden = redactBreakdown(result);
    assert.ok(!JSON.stringify(hidden).includes('amount'));
  });
});

describe('time analysis', () => {
  const latest = (key: string, today: string) => {
    const [o] = occurrences(OCCASIONS.find((x) => x.key === key)!, dayNumber(today));
    return [o!.year, isoDay(o!.from), isoDay(o!.to)];
  };

  it('dates the built-in occasions', () => {
    const today = '2026-12-31';
    assert.deepEqual(latest('nowruz', today), [1405, '2026-03-21', '2026-04-02']);
    assert.deepEqual(latest('eid-night', today), [1404, '2026-03-06', '2026-03-20']);
    assert.deepEqual(latest('yalda', today), [1405, '2026-12-14', '2026-12-21']);
    assert.deepEqual(latest('school', today), [1405, '2026-09-06', '2026-09-29']);
    assert.deepEqual(latest('black-friday', today), [2026, '2026-11-27', '2026-11-30']);
    assert.deepEqual(latest('singles', today), [2026, '2026-11-11', '2026-11-11']);
    assert.deepEqual(latest('ramadan', today), [1447, '2026-02-18', '2026-03-19']);
    assert.equal(latest('muharram', today)[0], 1448);
    assert.equal(latest('mother', today).length, 3);
  });

  it('places a sale by local weekday and hour', async () => {
    const store = await newStore('heat');
    // Saturday 26 December, 23:30 in Tehran (20:00 UTC).
    await load(store, [{ id: 1, paid: '2026-12-26T20:00:00Z', lines: [{ product: 1, name: 'x', total: 5, quantity: 1 }] }]);
    const { cells } = await services().time.heatmap([store], query(), NOW);
    assert.deepEqual(cells[0]![23], { orders: 1, sales: 5 });
  });

  it('compares an occasion with last year and with the days before, and honours corrections', async () => {
    const store = await newStore('occasion');
    const line = (total: number): Line[] => [{ product: 1, name: 'x', total, quantity: 1 }];
    await load(store, [
      { id: 1, paid: '2026-12-15T10:00:00+03:30', lines: line(800) },
      { id: 2, paid: '2026-12-07T10:00:00+03:30', lines: line(100) },
      { id: 3, paid: '2025-12-15T10:00:00+03:30', lines: line(400) },
    ]);
    const read = async () => {
      const { occasions } = await services().time.occasions(workspace, [store], undefined, NOW);
      return occasions.find((o) => o.key === 'yalda')!;
    };
    const yalda = await read();
    assert.equal(yalda.current!.netSales, 800);
    assert.equal(yalda.current!.daily, 100);
    assert.equal(yalda.lastYear!.netSales, 400);
    assert.equal(yalda.before!.netSales, 100);
    assert.equal(yalda.running, false);
  });

  it('lets only the owner manage occasions, and members see only what they were granted', async () => {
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
      const member = client();
      const { token } = (await owner('POST', `workspaces/${wid}/invites`, { label: 'همکار', sections: ['time'], allStores: false, storeIds: [a!.id] })).body;
      await member('POST', 'auth/register', { name: 'همکار', email: 'm@example.com', password: 'password123' });
      await member('POST', 'invites/accept', { token });
      const w = `workspaces/${wid}`;

      assert.equal((await member('GET', `${w}/stores/all/occasions`)).status, 200);
      assert.equal((await member('GET', `${w}/stores/all/heatmap`)).status, 200);
      assert.equal((await member('GET', `${w}/stores/${b!.id}/heatmap`)).status, 404);
      assert.equal((await member('GET', `${w}/stores/all/breakdown`)).status, 403);
      assert.equal((await member('GET', `${w}/stores/all/report`)).status, 403);
      assert.equal((await owner('GET', `${w}/stores/all/breakdown?by=city`)).status, 200);
      assert.equal((await owner('GET', `${w}/stores/all/report`)).body.stores.length, 2);

      const campaign = { name: 'جشنوارهٔ من', from: '2026-10-01', to: '2026-10-05' };
      assert.equal((await member('POST', `${w}/occasions`, campaign)).status, 403);
      assert.equal((await owner('POST', `${w}/occasions`, { ...campaign, to: '2026-09-01' })).status, 400);
      assert.equal((await owner('POST', `${w}/occasions`, campaign)).status, 201);
      const list = async () => (await owner('GET', `${w}/stores/all/occasions`)).body.occasions as any[];
      const added = (await list()).find((o) => o.key === 'custom');
      assert.equal(added.name, campaign.name);

      const ramadan = (await list()).find((o) => o.key === 'ramadan');
      const fix = { year: ramadan.year, from: '2025-03-02', to: '2025-03-30' };
      assert.equal((await member('PUT', `${w}/occasions/builtin/ramadan`, fix)).status, 403);
      assert.equal((await owner('PUT', `${w}/occasions/builtin/ramadan`, { ...fix, from: ramadan.from, to: ramadan.from })).status, 200);
      const fixed = (await list()).find((o) => o.key === 'ramadan');
      assert.deepEqual([fixed.corrected, fixed.days], [true, 1]);
      assert.equal((await owner('DELETE', `${w}/occasions/builtin/ramadan/${ramadan.year}`)).status, 200);
      assert.equal((await list()).find((o) => o.key === 'ramadan').corrected, false);
      assert.equal((await member('DELETE', `${w}/occasions/${added.id}`)).status, 403);
      assert.equal((await owner('DELETE', `${w}/occasions/${added.id}`)).status, 200);

      assert.equal((await member('PATCH', `${w}/settings`, { displayUnit: 'IRR' })).status, 403);
      assert.equal((await owner('PATCH', `${w}/settings`, { displayUnit: 'IRR' })).status, 200);
      assert.equal((await owner('GET', `${w}/stores/all/report`)).body.shownCurrency, 'IRR');
    } finally {
      await app.close();
    }
  });
});
