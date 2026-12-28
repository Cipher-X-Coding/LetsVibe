import type { ReportStore } from '../src/reports/report.service.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { eq } from 'drizzle-orm';
import { arrivals, cheques, deposits, expenses, stock, stores, users, workspaces } from '../src/db/schema.js';
import { booksTables } from '../src/cash/books.js';
import { renameChannels } from '../src/cash/channels.js';
import { statementLines } from '../src/cash/lines.js';
import { CashService, occurrences as payments } from '../src/cash/cash.service.js';
import { AlertService } from '../src/reports/alerts.service.js';
import { ClearanceService } from '../src/reports/clearance.service.js';
import { BreakdownService, type Dimension, gatewayFees } from '../src/reports/breakdown.service.js';
import { CustomerService } from '../src/reports/customers.service.js';
import { OrderInsightService } from '../src/reports/orders.service.js';
import { ProfitService } from '../src/reports/profit.service.js';
import { dayNumber, isoDay } from '../src/reports/jalali.js';
import { OCCASIONS, occurrences } from '../src/reports/occasions.js';
import { redactBreakdown, redactCustomers, redactGateways } from '../src/reports/redact.js';
import { ReportService, type ReportQuery } from '../src/reports/report.service.js';
import { TimeService } from '../src/reports/time.service.js';
import { ArrivalService } from '../src/reports/arrivals.service.js';
import { FollowupService } from '../src/followups/followups.service.js';
import { SearchService, type Sight } from '../src/search/search.service.js';
import { parseQuery } from '../src/search/text.js';
import { stockBody, syncBody } from '../src/sync/payload.js';
import { StockService } from '../src/reports/stock.service.js';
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

type Line = { product: number; variation?: number; name: string; parent?: string; total: number; quantity: number; cost?: number | null; categories?: string[]; attributes?: Record<string, string> };
interface Fake {
  id: number; paid: string; lines: Line[]; province?: string; city?: string; payment?: string; shipping?: number;
  coupons?: { code: string; discount: number }[];
  buyer?: string; status?: string;
  refunds?: { at: string; net: number; lines?: { product: number; variation?: number; total: number; quantity: number }[] }[];
}

async function load(store: typeof stores.$inferSelect, orders: Fake[]) {
  const sync = new SyncService(server.db);
  for (let i = 0; i < orders.length; i += 100) {
    await sync.apply(store.id, syncBody.parse({
      store: { name: store.name, currency: store.currency, timezone: store.timezone, piiEnabled: true },
      snapshotAt: 1, deleted: [], pending: 0, importTotal: 0, importDone: 0,
      orders: orders.slice(i, i + 100).map((o) => ({
        id: o.id, number: String(o.id), status: o.status ?? 'completed', currency: store.currency,
        total: o.lines.reduce((s, l) => s + l.total, 0) + (o.shipping ?? 0), totalTax: 0, shippingTotal: o.shipping ?? 0,
        shippingTax: 0, discountTotal: 0, feeTotal: 0, paymentMethod: o.payment ?? 'درگاه', shippingMethod: 'پست',
        province: o.province ?? 'تهران', city: o.city ?? 'تهران', customerKey: o.buyer ?? '', customer: o.buyer ? { name: o.buyer, mobile: `0912-${o.buyer}`, email: '', address: '' } : null,
        coupons: o.coupons ?? [], createdAt: o.paid, paidAt: o.paid,
        items: o.lines.map((l, j) => ({
          id: j + 1, productId: l.product, variationId: l.variation ?? 0, name: l.name, productName: l.parent ?? '',
          quantity: l.quantity, total: l.total, tax: 0, unitCost: l.cost ?? null, categories: (l.categories ?? []).map((name, k) => ({ id: k + 1, name })),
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
    assert.deepEqual(products.rows[0]!.ref, { kind: 'product', store: store.id, id: '1' });
    assert.deepEqual(products.rows[0]!.children![0]!.ref, { kind: 'variation', store: store.id, id: '1:12' });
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

describe('a gateway that changed what it keeps', () => {
  it('charges each sale the rate of its own day', () => {
    const fee = gatewayFees({ ...({} as ReportStore), gatewayFees: [{ gateway: 'اسنپ پی', percent: 8, tax: 1, earlier: [
      { before: '2026-03-01', percent: 7 }, { before: '2026-01-01', percent: 5, tax: 0.5 },
    ] }] });
    assert.deepEqual(['2025-12-31', '2026-01-01', '2026-02-28', '2026-03-01', undefined].map((day) => fee('اسنپ پی', day)), [5.5, 7, 7, 9, 9]);
    assert.equal(fee('کارت', '2026-01-01'), 0);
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

describe('customers', () => {
  const sale = (id: number, buyer: string, paid: string, total = 100, extra: Partial<Fake> = {}): Fake =>
    ({ id, buyer, paid, lines: [{ product: 1, name: 'کالا', total, quantity: 1 }], ...extra });
  const customers = () => {
    const { report } = services();
    return new CustomerService(server.db, report);
  };

  it('tells new from returning, the wait for a second purchase, months and segments', async () => {
    const store = await newStore('https://people.example');
    // The month of Dey 1405 starts on 22 December 2026.
    await load(store, [
      sale(1, 'a', '2026-09-01T10:00:00+03:30'),
      sale(2, 'a', '2026-09-11T10:00:00+03:30'),
      sale(3, 'a', at(23), 300),
      sale(4, 'b', at(24)),
      // Twice on one day is one purchase.
      sale(5, 'b', at(24, 11)),
      sale(6, 'c', '2025-01-10T10:00:00+03:30'),
      sale(7, '', at(25), 50),
      // Not a sale.
      sale(8, 'd', at(25), 100, { status: 'cancelled' }),
    ]);
    const r = await customers().customers([store], query(), NOW);
    assert.deepEqual(r.current, {
      new: { customers: 1, orders: 2, sales: 200 }, returning: { customers: 1, orders: 1, sales: 300 }, unknown: { orders: 1, sales: 50 },
    });
    assert.equal(r.total, 3);
    assert.deepEqual(r.bought, [2, 0, 1, 0]);
    assert.deepEqual([r.secondPurchase.customers, r.secondPurchase.medianDays], [1, 10]);
    assert.equal(r.secondPurchase.buckets[1]!.customers, 1);
    assert.deepEqual(r.segments.filter((s) => s.customers).map((s) => [s.key, s.customers, s.sales]),
      [['loyal', 1, 500], ['new', 1, 200], ['lost', 1, 100]]);
    // a joined in Shahrivar and came back in Dey, four months later; nothing in between.
    const shahrivar = r.cohorts.find((c) => c.month === '2026-08-23')!;
    assert.deepEqual([shahrivar.customers, shahrivar.returned], [1, [0, 0, 0, 100]]);
    assert.deepEqual(r.trend.at(-1), { month: '2026-12-22', newCustomers: 1, returningCustomers: 1, newSales: 200, returningSales: 300 });
    assert.deepEqual([r.ltv.customers, r.ltv.total, r.ltv.average, r.ltv.median], [3, 800, 266.67, 200]);
    assert.equal(r.ltv.top.length, 0, 'names are not returned without lookup access');
    assert.equal(r.rfm.customers, 3);
    assert.equal(r.rfm.bands.reduce((sum, band) => sum + band.customers, 0), 3);
    assert.deepEqual(r.rfm.distribution.recency.reduce((sum, n) => sum + n, 0), 3);

    const named = await customers().customers([store], query(), NOW, undefined, undefined, true);
    assert.deepEqual(named.ltv.top.map((p) => [p.name, p.ltv]), [['a', 500], ['b', 200], ['c', 100]]);

    const loyal = await customers().members([store], 'loyal', query(), NOW);
    assert.deepEqual(loyal.people.map((p) => [p.name, p.mobile, p.purchases, p.sales]), [['a', '0912-a', 3, 500]]);
    const redacted = redactCustomers(r);
    const hidden = JSON.stringify(redacted);
    assert.ok(!/sales/i.test(hidden));
    assert.deepEqual(redacted.ltv, { customers: 3, top: [] });
    assert.ok(!('monetary' in redacted.rfm.average));
    assert.ok(!('monetary' in redacted.rfm.distribution));
    assert.deepEqual(redacted.rfm.bands, []);
  });

  it('uses lifetime order value after refunds, even outside the selected period', async () => {
    const store = await newStore('https://lifetime-value.example');
    await load(store, [
      sale(1, 'a', '2025-01-01T10:00:00+03:30', 1000, {
        refunds: [{ at: '2026-12-30T10:00:00+03:30', net: 200 }],
      }),
      sale(2, 'a', at(23), 300),
      // Another order on the same day is still one purchase for RFM frequency.
      sale(3, 'a', at(23, 11), 100),
      sale(4, 'b', at(24), 500),
    ]);
    const service = customers();
    const result = await service.customers([store], query({ preset: 'today' }), NOW);
    assert.deepEqual([result.ltv.total, result.ltv.average, result.ltv.median], [1700, 850, 850]);
    const named = await service.customers([store], query({ preset: 'today' }), NOW, undefined, undefined, true);
    assert.deepEqual(named.ltv.top.map((p) => [p.name, p.ltv, p.purchases, p.recency]), [
      ['a', 1200, 2, 8], ['b', 500, 1, 7],
    ]);
  });

  it('puts each customer in the gateway group of their first purchase', async () => {
    const store = await newStore('https://groups-books.example');
    const grouped = { ...store, paymentGroups: [{ name: 'حضوری', gateways: ['کارتخوان'] }, { name: 'آنلاین', gateways: ['زرین‌پال'] }] };
    await load(store, [
      sale(1, 'a', at(23), 100, { payment: 'کارتخوان' }),
      // Came in at the shop, so this later online purchase stays with the shop.
      sale(2, 'a', at(24), 300, { payment: 'زرین‌پال' }),
      sale(3, 'b', at(24), 50, { payment: 'زرین‌پال' }),
      sale(4, 'c', at(24), 70, { payment: 'کیف پول' }),
    ]);
    const r = await customers().customers([grouped], query(), NOW);
    assert.deepEqual(r.groups.map((g) => [g.name, g.customers, g.again, g.medianDays, g.sales]),
      [['حضوری', 1, 100, 1, 400], ['آنلاین', 1, 0, null, 50], ['بدون دسته', 1, 0, null, 70]]);
    const shop = await customers().customers([grouped], query(), NOW, undefined, 'حضوری');
    assert.deepEqual([shop.group, shop.total, shop.current.new.sales, shop.groups.length], ['حضوری', 1, 400, 3]);
    assert.equal((await customers().customers([grouped], query(), NOW, undefined, '')).total, 1);
    assert.equal((await customers().customers([grouped], query(), NOW, undefined, 'حذف‌شده')).total, 3);
    const online = await customers().members([grouped], 'new', query(), NOW, undefined, 'آنلاین');
    assert.deepEqual(online.people.map((p) => p.name), ['b']);
    assert.ok(!/sales/i.test(JSON.stringify(redactCustomers(r))));
  });

  it('counts how much of what was sold came back, by product and size', async () => {
    const store = await newStore('https://returns.example');
    const line = (variation: number, size: string, quantity: number) =>
      ({ product: 1, variation, parent: 'کفش', name: `کفش - ${size}`, total: 100 * quantity, quantity, attributes: { سایز: size } });
    await load(store, [
      { id: 1, paid: at(23), lines: [line(11, '۴۰', 2), line(12, '۴۱', 1)], refunds: [{ at: at(24), net: 100, lines: [{ product: 1, variation: 11, total: 100, quantity: 1 }] }] },
      // Refunded whole by changing its status: no refunded lines.
      { id: 2, paid: at(23), status: 'refunded', lines: [line(12, '۴۱', 1)], refunds: [{ at: at(24), net: 100 }] },
      // Money given back without naming a product.
      { id: 3, paid: at(23), lines: [line(11, '۴۰', 2)], refunds: [{ at: at(24), net: 10 }] },
      // Returned after the range ended, but sold in it.
      { id: 4, paid: at(23), lines: [line(11, '۴۰', 1)], refunds: [{ at: '2027-03-01T10:00:00+03:30', net: 100, lines: [{ product: 1, variation: 11, total: 100, quantity: 1 }] }] },
    ]);
    const { report } = services();
    const r = await new OrderInsightService(server.db, report).returns([store], query(), NOW);
    assert.deepEqual([r.total.sold, r.total.returned, r.unattributed], [7, 3, 1]);
    assert.deepEqual(r.products.map((p) => [p.name, p.sold, p.returned, p.variations.map((v) => [v.name, v.sold, v.returned])]),
      [['کفش', 7, 3, [['۴۰', 5, 2], ['۴۱', 2, 1]]]]);
    assert.deepEqual(r.attributes.map((a) => [a.name, a.values.map((v) => [v.name, v.rate])]), [['سایز', [['۴۰', 40], ['۴۱', 50]]]]);
  });

  it('tells profit from the cost each line had, and leaves unknown costs out', async () => {
    const store = await newStore('https://profit.example');
    const line = (product: number, total: number, quantity: number, cost: number | null) =>
      ({ product, name: `کالا ${product}`, total, quantity, cost });
    await load(store, [
      // One of the two comes back: 100 of sales and 60 of cost stay.
      { id: 1, paid: at(23), lines: [line(1, 200, 2, 60)], refunds: [{ at: at(24), net: 100, lines: [{ product: 1, total: 100, quantity: 1 }] }] },
      // Unknown is not free; a real zero is.
      { id: 2, paid: at(23), lines: [line(2, 500, 1, null), line(3, 50, 1, 0)] },
      { id: 3, paid: at(23), status: 'refunded', lines: [line(1, 200, 2, 60)], refunds: [{ at: at(24), net: 200 }] },
      // Money back without a product comes off the whole.
      { id: 4, paid: at(23), lines: [line(1, 100, 1, 70)], refunds: [{ at: at(24), net: 10 }] },
    ]);
    const { report } = services();
    const profit = () => new ProfitService(server.db, report).profit([store], query(), NOW);
    const r = await profit();
    assert.deepEqual([r.current.sales, r.current.costedSales, r.current.cost, r.current.profit, r.current.unknownSales, r.current.unknownQuantity, r.current.zeroQuantity, r.current.bareRefunds],
      [750, 250, 130, 110, 500, 1, 1, 10]);
    // The days add up to the whole.
    assert.equal(r.series.reduce((sum, d) => sum + d.profit, 0), r.current.profit);
    assert.equal(r.series.reduce((sum, d) => sum + d.cost, 0), r.current.cost);
    assert.deepEqual(r.products.map((p) => [p.name, p.profit, p.cost, p.unknownQuantity]),
      [['کالا 3', 50, 0, 0], ['کالا 1', 70, 130, 0], ['کالا 2', 0, 0, 1]].sort((a, b) => (b[1] as number) - (a[1] as number)));

    // A newer snapshot with another price keeps the first cost; one that was unknown is filled in.
    await new SyncService(server.db).apply(store.id, syncBody.parse({
      store: { name: store.name, currency: store.currency, timezone: store.timezone, piiEnabled: true },
      snapshotAt: 2, deleted: [], pending: 0, importTotal: 0, importDone: 0,
      orders: [{
        id: 2, number: '2', status: 'completed', currency: 'IRT', total: 550, totalTax: 0, shippingTotal: 0, shippingTax: 0, discountTotal: 0, feeTotal: 0,
        paymentMethod: '', shippingMethod: '', province: '', city: '', customerKey: '', customer: null, coupons: [], createdAt: at(23), paidAt: at(23), refunds: [],
        items: [
          { id: 1, productId: 2, variationId: 0, name: 'کالا 2', quantity: 1, total: 500, tax: 0, categories: [], unitCost: 300 },
          { id: 2, productId: 3, variationId: 0, name: 'کالا 3', quantity: 1, total: 50, tax: 0, categories: [], unitCost: 40 },
        ],
      }],
    }));
    const later = await profit();
    assert.deepEqual([later.current.cost, later.current.profit, later.current.unknownQuantity], [430, 310, 0]);
  });

  it('splits profit by the gateway group each order was paid through', async () => {
    const store = await newStore('https://profit-groups.example');
    const grouped = { ...store, paymentGroups: [{ name: 'حضوری', gateways: ['کارتخوان'] }, { name: 'آنلاین', gateways: ['زرین‌پال'] }] };
    const line = (total: number, cost: number) => ({ product: 1, name: 'کالا', total, quantity: 1, cost });
    await load(store, [
      { id: 1, paid: at(23), payment: 'کارتخوان', lines: [line(100, 60)] },
      { id: 2, paid: at(23), payment: 'زرین‌پال', lines: [line(300, 100)], refunds: [{ at: at(24), net: 10 }] },
      { id: 3, paid: at(24), payment: 'کیف پول', lines: [line(50, 20)] },
    ]);
    const { report } = services();
    const profit = (group?: string) => new ProfitService(server.db, report).profit([grouped], query(), NOW, undefined, group);
    const r = await profit();
    assert.deepEqual([r.group, r.current.profit, r.groups.map((g) => [g.name, g.sales, g.cost, g.profit])],
      [null, 260, [['حضوری', 100, 60, 40], ['آنلاین', 300, 100, 190], ['بدون دسته', 50, 20, 30]]]);
    const online = await profit('آنلاین');
    assert.deepEqual([online.current.profit, online.current.bareRefunds, online.products.map((p) => p.profit), online.groups.length], [190, 10, [200], 3]);
    assert.equal((await profit('')).current.profit, 30);
    assert.equal((await profit('حذف‌شده')).current.profit, 260);
  });

  it('takes each gateway\'s fee off the profit of what was paid through it', async () => {
    const store = await newStore('https://fees.example');
    const charged = { ...store, gatewayFees: [{ gateway: 'اسنپ پی', percent: 10 }] };
    const line = (product: number, total: number, cost: number | null) => ({ product, name: `کالا ${product}`, total, quantity: 1, cost });
    await load(store, [
      // Half of what was paid belongs to the line without a cost, so half of the fee stays off the profit.
      { id: 1, paid: at(23), payment: 'اسنپ پی', lines: [line(1, 100, 60), line(2, 100, null)] },
      { id: 2, paid: at(23), payment: 'زرین‌پال', lines: [line(1, 100, 60)] },
      { id: 3, paid: at(23), payment: 'اسنپ پی', status: 'refunded', lines: [line(1, 100, 60)], refunds: [{ at: at(24), net: 100 }] },
    ]);
    const { report } = services();
    const r = await new ProfitService(server.db, report).profit([charged], query(), NOW);
    assert.deepEqual([r.current.fee, r.current.feeAll, r.current.profit], [10, 20, 70]);
    assert.deepEqual(r.gateways.map((g) => [g.name, g.percent, g.feeAll, g.fee, g.profit]),
      [['زرین‌پال', 0, 0, 0, 40], ['اسنپ پی', 10, 20, 10, 30]]);
    assert.deepEqual(r.products.map((p) => [p.name, p.fee, p.profit]), [['کالا 1', 10, 70], ['کالا 2', 0, 0]]);
  });

  it('counts which gateways lose orders, and what is bought together', async () => {
    const store = await newStore('https://gateways.example');
    const line = (product: number, name: string) => ({ product, name, total: 100, quantity: 1 });
    const basket = [line(1, 'کیف'), line(2, 'کمربند')];
    await load(store, [
      { id: 1, paid: at(23), payment: 'ترب پی', lines: basket },
      { id: 2, paid: at(23), payment: 'ترب پی', lines: basket },
      { id: 3, paid: at(23), payment: 'ترب پی', status: 'failed', lines: [line(1, 'کیف')] },
      { id: 4, paid: at(23), payment: 'ترب پی', status: 'cancelled', lines: [line(1, 'کیف')] },
      { id: 5, paid: at(23), payment: 'ترب پی', status: 'pending', lines: [line(1, 'کیف')] },
      { id: 6, paid: at(23), payment: 'اسنپ پی', lines: [line(1, 'کیف')] },
    ]);
    const { report } = services();
    const insights = new OrderInsightService(server.db, report);
    const g = await insights.gateways([store], query(), NOW);
    assert.deepEqual(g.rows.map((r) => [r.name, r.paid, r.failed, r.cancelled, r.waiting, r.lost, r.rate]),
      [['ترب پی', 2, 1, 1, 1, 200, 50], ['اسنپ پی', 1, 0, 0, 0, 0, 100]]);
    assert.equal(g.total.rate, 60);
    assert.ok(!JSON.stringify(redactGateways(g)).includes('lost'));

    const t = await insights.together([store], query(), NOW);
    assert.deepEqual([t.orders, t.multiple], [3, 2]);
    assert.deepEqual(t.rows.map((r) => [r.a, r.b, r.orders, r.ofA, r.ofB]), [['کمربند', 'کیف', 2, 100, 66.7]]);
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

describe('search', () => {
  const owner: Sight = { catalog: true, people: true, amounts: true };

  it('finds anything sent by a store, however it was typed, and opens its card', async () => {
    const store = await newStore('https://search.example', { displayUnit: 'IRR' });
    const line = (variation: number, colour: string) => ({
      product: 7, variation, parent: 'تیشرت', name: `تیشرت - ${colour}`, total: 200, quantity: 2,
      categories: ['پوشاک'], attributes: { رنگ: colour },
    });
    await load(store, [
      { id: 5012, paid: at(23), buyer: 'علي رضايي', city: 'کرج', province: 'البرز', payment: 'اسنپ‌پی', coupons: [{ code: 'YALDA', discount: 20 }], lines: [line(71, 'مشکی')] },
      { id: 5013, paid: at(24), buyer: 'علي رضايي', lines: [line(72, 'سفید')], refunds: [{ at: at(24), net: 50 }] },
    ]);
    const search = new SearchService(server.db);
    const find = async (q: string, sight = owner) => (await search.search([store], parseQuery(q), sight, 5)).groups;
    const titles = async (q: string, sight = owner) => Object.fromEntries((await find(q, sight)).map((g) => [g.kind, g.hits.map((h) => h.title)]));

    // Persian letters for Arabic ones; customer and their orders under their own headings.
    assert.deepEqual(await titles('علی رضایی'), { customer: ['علي رضايي'], order: ['سفارش 5013', 'سفارش 5012'] });
    // Persian digits, and a phone number written another way.
    assert.deepEqual((await titles('#۵۰۱۲')).order, ['سفارش 5012']);
    assert.deepEqual((await titles('۰۹۱۲-علي')).customer, undefined);
    assert.deepEqual(await titles('تی شرت مشکی'), { variation: ['تیشرت - مشکی'] });
    assert.deepEqual((await titles('تیشرت')).product, ['تیشرت']);
    assert.deepEqual((await titles('پوشاک')).category, ['پوشاک']);
    assert.deepEqual((await titles('اسنپ پی')).gateway, ['اسنپ‌پی']);
    assert.deepEqual((await titles('yalda')).coupon, ['yalda']);
    assert.deepEqual((await titles('کرج')).city, ['کرج (البرز)']);
    const typo = await find('تیشرب');
    assert.deepEqual([typo[0]!.guessed, typo.some((g) => g.kind === 'product')], [true, true]);
    assert.deepEqual(await find('%%'), []);
    assert.deepEqual(await find('چیزی‌دیگر'), []);
    // An order is found by what it came to, in the shown unit.
    assert.deepEqual((await titles('2000')).order, ['سفارش 5013', 'سفارش 5012']);

    const customer = (await find('رضایی'))[0]!.hits[0]!;
    assert.deepEqual([customer.count, customer.money], [2, { amount: 3500, currency: 'IRR' }]);
    for (const q of ['علی', 'تیشرت', 'مشکی', 'پوشاک', 'اسنپ', 'yalda', 'کرج', 'البرز', 'پست', '5012']) {
      for (const g of await find(q)) {
        for (const hit of g.hits) assert.ok(await search.detail(store, hit.kind, hit.id, owner), `${q} ${hit.kind}`);
      }
    }
    assert.equal(await search.detail(store, 'order', '999', owner), null);
    const productCard = await search.detail(store, 'product', '7', owner);
    const recentOrders = productCard?.lists.find((list) => list.title === 'آخرین سفارش‌ها');
    assert.ok(recentOrders?.rows.some((row) => row.phone?.startsWith('0912-')), 'buyer phone is on the order row');

    // Without amounts there is no money anywhere, and no finding by it; without lookup, no people.
    const counts: Sight = { catalog: true, people: true, amounts: false };
    assert.equal((await titles('2000', counts)).order, undefined);
    assert.ok(!JSON.stringify([await find('علی', counts), await search.detail(store, 'order', '5012', counts),
      await search.detail(store, 'customer', customer.id, counts)]).includes('"money"'));
    const goods: Sight = { catalog: true, people: false, amounts: true };
    assert.deepEqual(await titles('علی', goods), {});
    assert.ok(!JSON.stringify(await search.detail(store, 'product', '7', goods)).includes('رضايي'));
  });
});

describe('follow-ups', () => {
  it('lists who did not finish and has not bought since, and counts who comes back after a call', async () => {
    const store = await newStore('https://followups.example');
    const lines = [{ product: 1, name: 'کیف', total: 100, quantity: 1 }];
    const order = (id: number, day: number, buyer: string, status = 'completed') => ({ id, paid: at(day), buyer, status, lines });
    await load(store, [
      order(1, 23, '1111111', 'failed'), order(2, 24, '1111111', 'cancelled'),
      // Paid on the next try, without being called.
      order(3, 23, '2222222', 'failed'), order(4, 24, '2222222'),
      order(5, 23, '3333333', 'pending'),
      // No phone at all.
      order(6, 23, '', 'failed'),
    ]);
    const service = new FollowupService(server.db);
    const list = () => service.list([store], 30, true, NOW);
    const first = await list();
    assert.deepEqual(first.waiting.map((f) => [f.mobile, f.attempts, f.status]), [['0912-1111111', 2, 'cancelled'], ['0912-3333333', 1, 'pending']]);
    assert.deepEqual([first.noContact, first.totals.waitingMoney], [1, [{ amount: 200, currency: 'IRT' }]]);

    const [called, other] = first.waiting;
    const [user] = await server.db.insert(users).values({ name: 'همکار', email: 'follow@example.com' }).returning();
    await service.mark(store.id, called!.person, user!.id, 'فردا', new Date(at(25)));
    await service.mark(store.id, other!.person, user!.id, '', new Date(at(25)));
    await load(store, [order(7, 26, '1111111')]);
    const after = await list();
    assert.deepEqual([after.waiting.length, after.totals.followed, after.totals.bought, after.totals.boughtMoney], [0, 2, 1, [{ amount: 100, currency: 'IRT' }]]);
    assert.equal(after.followed.find((f) => f.person === called!.person)!.followed!.by, 'همکار');
    const results = () => service.results([store], 30, true, NOW);
    const outcome = await results();
    assert.deepEqual([outcome.people, outcome.bought, outcome.open, outcome.money], [2, 1, 1, [{ amount: 100, currency: 'IRT' }]]);
    // Called again from another list: the first call keeps its purchase, and the second has none of its own yet.
    await service.mark(store.id, called!.person, user!.id, '', new Date(at(27)), 'due');
    const twice = await results();
    assert.deepEqual([twice.people, twice.bought, twice.sources.map((s) => [s.key, s.people, s.bought])], [2, 1, [['order', 2, 1], ['due', 1, 0]]]);
    await service.unmark(store.id, called!.person);
    assert.deepEqual((await results()).sources.map((s) => s.key), ['order']);
    await service.unmark(store.id, other!.person);
    assert.deepEqual((await list()).waiting.map((f) => f.person), [other!.person]);
    assert.ok(!JSON.stringify(await service.list([store], 30, false, NOW)).includes('amount'));
  });
});

describe('stock', () => {
  it('tells how many days what is in stock lasts, and forgets what the shop no longer has', async () => {
    const store = await newStore('https://stock.example');
    const line = (product: number, variation: number, quantity: number) => ({ product, variation, name: 'x', total: 1, quantity });
    await load(store, [
      // Thirty pieces in thirty days, two of them returned later.
      { id: 1, paid: '2026-12-01T13:00:00+03:30', lines: [line(1, 11, 2)] },
      { id: 2, paid: at(23), lines: [line(1, 11, 30), line(2, 21, 7), line(2, 22, 7)],
        refunds: [{ at: at(24), net: 1, lines: [{ product: 1, variation: 11, total: 1, quantity: 2 }] }] },
    ]);
    const sync = new SyncService(server.db);
    const item = (productId: number, variationId: number, quantity: number | null, status = 'instock') =>
      ({ productId, variationId, productName: `p${productId}`, name: variationId ? `v${variationId}` : '', quantity, status });
    const send = (snapshotAt: number, done: boolean, items: ReturnType<typeof item>[]) => sync.applyStock(store.id, stockBody.parse({ snapshotAt, done, items }));
    await send(1, true, [item(9, 0, 1)]);
    await send(2, false, [item(1, 11, 10), item(2, 0, 28)]);
    await send(2, true, [item(3, 0, 5), item(4, 0, null), item(5, 0, 0, 'outofstock')]);

    const r = await new StockService(server.db).stock([store], 30, NOW);
    // Pictures: only secure addresses, and a product borrows a variation's when it has no row.
    const picture = (variationId: number, image: string) => ({ ...item(9, variationId, 1), image });
    await send(3, false, [picture(91, 'https://stock.example/a.jpg'), picture(92, 'http://stock.example/b.jpg')]);
    assert.deepEqual(await new StockService(server.db).images([store.id]), {
      [`${store.id}:9`]: 'https://stock.example/a.jpg', [`${store.id}:9:91`]: 'https://stock.example/a.jpg',
    });
    assert.deepEqual(r.rows.map((x) => [x.product, x.state, x.sold, x.daysLeft]).sort(), [
      // 30 kept over 30 days; the variations of the second share its stock and 14 over 9 days.
      ['p1', 'soon', 30, 10], ['p2', 'enough', 14, 18], ['p3', 'idle', 0, null], ['p4', 'uncounted', 0, null], ['p5', 'out', 0, null],
    ]);
  });
});

describe('slipping customers and first products', () => {
  it('finds regulars who are late, and how often a first product brings people back', async () => {
    const store = await newStore('https://loyalty.example');
    const sale = (id: number, buyer: string, paid: string, product = 1): Fake =>
      ({ id, buyer, paid, lines: [{ product, name: `کالا ${product}`, total: 100, quantity: 1 }] });
    const day = (date: string) => `${date}T10:00:00+03:30`;
    await load(store, [
      // Bought every ten days, then stayed away for months.
      sale(1, 'late', day('2026-08-01')), sale(2, 'late', day('2026-08-11')), sale(3, 'late', day('2026-08-21'), 2),
      // Buys every hundred days, so a hundred and ten days is not yet late.
      sale(4, 'slow', day('2026-05-26')), sale(5, 'slow', day('2026-09-03')),
      // Four more who started with product 1 and never came back, and one too recent to count.
      sale(6, 'a', day('2026-07-01')), sale(7, 'b', day('2026-07-01')), sale(8, 'c', day('2026-07-01')), sale(9, 'd', day('2026-07-01')),
      sale(10, 'e', at(23)),
    ]);
    const { report } = services();
    const people = new CustomerService(server.db, report);
    const late = await people.slipping([store], query(), NOW);
    assert.deepEqual(late.people.map((p) => [p.name, p.every, p.purchases, p.items, p.sales]), [['late', 10, 3, ['کالا 2'], 300]]);
    assert.equal(late.people[0]!.rfm, undefined, 'RFM is opt-in');
    const scored = await people.slipping([store], query(), NOW, undefined, undefined, 'slipping', true, true);
    assert.deepEqual(Object.keys(scored.people[0]!.rfm!).sort(), ['band', 'frequency', 'monetary', 'recency', 'total']);
    const countsOnly = await people.slipping([store], query(), NOW, undefined, undefined, 'slipping', true, false);
    assert.deepEqual(Object.keys(countsOnly.people[0]!.rfm!).sort(), ['frequency', 'recency']);
    assert.ok(!JSON.stringify(countsOnly.people[0]!.rfm).includes('monetary'));
    // The slow one is past their usual day but not late yet; the late one is no longer merely due.
    assert.deepEqual((await people.slipping([store], query(), NOW, undefined, undefined, 'due')).people.map((p) => [p.name, p.every, p.ago]), [['slow', 100, 119]]);
    const soon = await people.slipping([store], query(), new Date('2026-09-02T12:00:00+03:30'), undefined, undefined, 'due');
    assert.deepEqual(soon.people.map((p) => [p.name, p.every, p.ago]), [['late', 10, 12]]);
    const first = await people.firstProducts([store], query(), NOW);
    // late came back in 10 days; slow only after 100.
    assert.deepEqual([first.customers, first.rate], [6, 16.7]);
    assert.deepEqual(first.products.map((p) => [p.name, p.customers, p.returned, p.medianDays]), [['کالا 1', 6, 1, 10]]);
  });
});

describe('troubled customers', () => {
  it('counts returns and real cancellations, not a retry or a failed payment', async () => {
    const store = await newStore('https://trouble.example');
    const day = (date: string) => `${date}T10:00:00+03:30`;
    const sale = (id: number, buyer: string, date: string, extra: Partial<Fake> = {}): Fake =>
      ({ id, buyer, paid: day(date), lines: [{ product: 1, name: 'کالا', total: 100, quantity: 1 }], ...extra });
    await load(store, [
      sale(1, 'often', '2026-08-01', { status: 'refunded' }), sale(2, 'often', '2026-09-01', { status: 'cancelled' }),
      sale(3, 'often', '2026-10-01'),
      // Cancelled and bought the same day, and failures: neither is trouble.
      sale(4, 'retry', '2026-08-01', { status: 'cancelled' }), sale(5, 'retry', '2026-08-01'),
      sale(6, 'retry', '2026-09-01', { status: 'failed' }), sale(7, 'retry', '2026-10-01', { status: 'failed' }),
    ]);
    const { report } = services();
    const found = await new CustomerService(server.db, report).troubled([store], query(), NOW);
    assert.deepEqual(found.people.map((p) => [p.name, p.returned, p.cancelled, p.kept]), [['often', 1, 1, 1]]);
  });
});

describe('what to buy', () => {
  it('suggests enough for the wait and after it, and does not hold empty days against a thing', async () => {
    const store = await newStore('https://restock.example');
    const line = (product: number, quantity: number) => ({ product, name: 'x', total: 1, quantity });
    await load(store, [
      // Product 1 sells a piece a day; product 2 sold twenty over ten days and has been gone since.
      { id: 1, paid: '2026-11-01T13:00:00+03:30', lines: [line(1, 1)] },
      { id: 2, paid: at(20), lines: [line(1, 30)] },
      { id: 3, paid: '2026-12-01T13:00:00+03:30', lines: [line(2, 10)] },
      { id: 4, paid: '2026-12-11T13:00:00+03:30', lines: [line(2, 10), line(3, 1)] },
    ]);
    await new SyncService(server.db).applyStock(store.id, { snapshotAt: 1, done: true, items: [[1, 5], [2, 0], [3, 0]].map(([productId, quantity]) =>
      ({ productId: productId!, variationId: 0, productName: `کالا ${productId}`, name: '', quantity: quantity!, status: quantity ? 'instock' : 'outofstock', image: '', cost: null })) });
    const found = await new StockService(server.db).restock([store], 7, 30, NOW);
    // Product 3 has sold once: no pace to speak of.
    assert.deepEqual(found.rows.map((r) => [r.product, r.sold, r.days, r.suggested, r.orderIn]), [['کالا 2', 20, 10, 74, -7], ['کالا 1', 30, 30, 32, -2]]);
  });
});

describe('deliveries', () => {
  it('notices goods coming in, not sales or cancellations, and tells how fast each delivery sells', async () => {
    const store = await newStore('https://arrivals.example');
    const sync = new SyncService(server.db);
    let shot = 0;
    const picture = (quantity: number, extra: [number, number][] = []) => sync.applyStock(store.id, {
      snapshotAt: ++shot, done: true,
      items: [[1, quantity] as [number, number], ...extra].map(([productId, n]) =>
        ({ productId, variationId: 0, productName: `کالا ${productId}`, name: '', quantity: n, status: 'instock', image: '', cost: null })),
    });
    const service = new ArrivalService(server.db);
    const report = async () => {
      const [fresh] = await server.db.select().from(stores).where(eq(stores.id, store.id));
      return service.report([fresh!], new Date(Date.now() + 20 * 86_400_000));
    };
    const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
    const sale = (id: number, quantity: number, days: number, status = 'completed') =>
      ({ id, paid: soon(days), status, lines: [{ product: 1, name: 'کالا 1', total: 100, quantity }] });

    await picture(5);
    // The first pictures are the starting point, not a delivery.
    await picture(5);
    assert.deepEqual((await report()).rows, []);
    await load(store, [sale(1, 2, 0, 'processing')]);
    await picture(3);
    // Cancelled: the pieces go back on the shelf.
    await server.db.$client.query("update orders set status = 'cancelled' where store_id = $1 and order_id = 1", [store.id]);
    await picture(5);
    assert.deepEqual((await report()).rows, []);
    // Twenty come in, and something new appears.
    await picture(25, [[2, 4]]);
    const rows = async () => (await report()).rows.filter((r) => !r.estimated).map((r) => [r.productId, r.received, r.before, r.sold]).sort();
    assert.deepEqual(await rows(), [[1, 20, 5, 0], [2, 4, 0, 0]]);

    await load(store, [sale(2, 13, 2), sale(3, 12, 9)]);
    await picture(0, [[2, 4]]);
    const first = (await report()).rows.find((r) => r.productId === 1)!;
    assert.deepEqual([first.sold, first.percent, first.daysToFirst, first.daysToHalf, first.daysToMost, first.soldOut], [25, 100, 2, 2, 9, true]);

    await service.save(store, { id: first.id, date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' }), received: 45, before: 5 });
    const fixed = (await report()).rows.find((r) => r.productId === 1)!;
    assert.deepEqual([fixed.received, fixed.percent, fixed.manual], [45, 50, true]);
    await service.remove(store.id, first.id);
    assert.deepEqual((await report()).rows.filter((r) => r.productId === 1).map((r) => [r.estimated, r.sold]), [[true, 25]]);
  });
  it('writes a manual delivery at midnight in the store timezone', async () => {
    const service = new ArrivalService(server.db);
    const clock = new Date('2026-12-30T20:45:00Z');
    for (const [timezone, expected] of [
      ['UTC', '2026-12-30T00:00:00.000Z'], ['-05:00', '2026-12-30T05:00:00.000Z'],
      ['+03:30', '2026-12-29T20:30:00.000Z'], ['Asia/Tehran', '2026-12-29T20:30:00.000Z'],
      ['America/New_York', '2026-12-30T05:00:00.000Z'],
    ] as const) {
      const store = await newStore(`arrival timezone ${timezone}`, { timezone });
      await server.db.insert(stock).values({
        storeId: store.id, productId: 1, variationId: 0, productName: 'کالا', name: '', quantity: '5', status: 'instock', snapshotAt: 1,
      });
      await service.save(store, { productId: 1, variationId: 0, date: '2026-12-30', received: 5, before: 0 }, clock);
      const [row] = await server.db.select().from(arrivals).where(eq(arrivals.storeId, store.id));
      assert.equal(row!.at.toISOString(), expected, timezone);
      const found = await service.report([store], clock);
      assert.equal(found.rows.find((r) => r.productId === 1)?.date, '2026-12-30', timezone);
    }
  });
});

describe('alerts', () => {
  const NOON = new Date('2026-12-23T12:00:00+03:30');
  const make = () => {
    const { report } = services();
    return new AlertService(server.db, report, new StockService(server.db), new FollowupService(server.db));
  };

  it('warns about a quiet day, a failing gateway and silence, and says nothing of a usual day', async () => {
    const store = await newStore('https://alerts.example');
    const orders: Fake[] = [];
    let id = 0;
    const add = (when: Date, extra: Partial<Fake> = {}) =>
      orders.push({ id: ++id, buyer: `b${id}`, paid: when.toISOString(), lines: [{ product: 1, name: 'کالا', total: 100, quantity: 1 }], ...extra });
    // Six orders every morning for ten weeks, up to the day before yesterday.
    for (let back = 70; back >= 2; back--) {
      for (let i = 0; i < 6; i++) add(new Date(NOON.getTime() - back * 86_400_000 - 3 * 3_600_000 - i), { payment: 'درگاه' });
    }
    // Yesterday was usual, this morning has nothing but failures.
    for (let i = 0; i < 6; i++) add(new Date(NOON.getTime() - 86_400_000 - 3 * 3_600_000 - i), { payment: 'درگاه' });
    for (let i = 0; i < 12; i++) add(new Date(NOON.getTime() - 3_600_000 - i), { payment: 'درگاه', status: 'failed' });
    await load(store, orders);
    const found = await make().alerts([store], true, NOON);
    assert.deepEqual(found.alerts.map((a) => [a.key.slice(a.key.indexOf(':') + 1), a.level]), [['today', 'bad'], ['gateway:درگاه', 'bad']]);
    // Gateways belong to the breakdown section.
    assert.equal((await make().alerts([store], false, NOON)).alerts.length, 1);
    const silent = { ...store, secret: 'x', stockAt: new Date(NOON.getTime() - 10 * 3_600_000), lastSyncAt: null };
    assert.deepEqual((await make().alerts([silent], true, NOON)).alerts.map((a) => a.title), ['داده از سایت نمی‌رسد']);
    // At eight in the morning nothing is expected yet.
    assert.deepEqual((await make().alerts([store], false, new Date('2026-12-23T08:00:00+03:30'))).alerts, []);
  });
});

describe('late orders and idle stock', () => {
  it('lists paid orders left waiting, and what to do with stock that does not sell', async () => {
    const store = await newStore('https://late.example');
    const hat = { product: 1, name: 'کلاه', total: 200, quantity: 1, cost: 40 };
    const mug = { product: 2, name: 'ماگ', total: 100, quantity: 1, cost: 40 };
    await load(store, [
      // The hat and the mug were bought together long ago; the mug still sells.
      { id: 1, buyer: 'a', paid: '2026-07-01T10:00:00+03:30', status: 'completed', lines: [hat, mug] },
      { id: 2, buyer: 'b', paid: at(23), status: 'completed', lines: [mug] },
      { id: 3, buyer: 'c', paid: '2026-12-18T10:00:00+03:30', status: 'processing', lines: [mug] },
    ]);
    const followups = new FollowupService(server.db);
    const late = await followups.delayed([store], 3, true, new Date('2026-12-25T12:00:00+03:30'));
    assert.deepEqual([late.rows.map((r) => [r.name, r.days]), late.unused], [[['c', 7]], []]);
    const watch = new AlertService(server.db, services().report, new StockService(server.db), followups);
    const warned = async (lookup: boolean) => (await watch.alerts([store], false, new Date('2026-12-25T12:00:00+03:30'), lookup)).alerts.map((x) => x.to);
    // Only those who may look orders up are told of the late ones.
    assert.deepEqual([await warned(true), await warned(false)], [['/followups?list=late'], []]);

    const item = (productId: number, name: string, quantity: number) =>
      ({ productId, variationId: 0, productName: name, name: '', quantity, status: 'instock' });
    await new SyncService(server.db).applyStock(store.id, stockBody.parse({ snapshotAt: 1, done: true, items: [item(1, 'کلاه', 10), item(2, 'ماگ', 50)] }));
    const idle = new ClearanceService(server.db, new StockService(server.db));
    const fresh = { ...store, stockAt: NOW };
    const found = await idle.clearance([fresh], 60, { amounts: true, costs: true }, NOW);
    assert.deepEqual(found.rows.map((r) => [r.product, r.tied, r.discount, r.partner]),
      [['کلاه', 400, { max: 80, suggested: 30 }, { name: 'ماگ', together: 1 }]]);
    assert.equal(found.rows[0]!.costSource, 'order');
    assert.equal(found.rows[0]!.estimated, true);
    assert.equal(found.estimatedTied, 400);
    const scenario = await idle.clearance([fresh], 60, { amounts: true, costs: true }, NOW, undefined, { discount: 10, quantity: 4 });
    assert.deepEqual(scenario.rows[0]!.scenario, {
      discount: 10, currency: 'IRT', sellableQuantity: 4, price: 180,
      unitProfit: 140, revenue: 720, profit: 560, baselineProfit: 640, feePercent: 0,
    });
    assert.deepEqual(scenario.scenario, {
      discount: 10, requestedQuantity: 4, sellableQuantity: 4, unknownQuantity: 0, unknownCost: 0,
      profits: [{ currency: 'IRT', amount: 560 }],
    });
    const charged = await idle.clearance([{ ...fresh, gatewayFees: [{ gateway: 'test', percent: 10, tax: 1 }] }],
      60, { amounts: true, costs: true }, NOW, undefined, { discount: 10, quantity: 4 });
    assert.equal(charged.rows[0]!.scenario!.feePercent, 11);
    assert.equal(charged.rows[0]!.scenario!.unitProfit, 120.2);
    assert.equal(charged.rows[0]!.scenario!.profit, 480.8);
    const hiddenScenario = await idle.clearance([fresh], 60, { amounts: false, costs: false }, NOW, undefined, { discount: 10 });
    assert.equal(hiddenScenario.rows[0]!.scenario!.price, undefined);
    assert.equal(hiddenScenario.rows[0]!.scenario!.profit, undefined);
    assert.equal(hiddenScenario.scenario!.profits, undefined);
    const hidden = await idle.clearance([fresh], 60, { amounts: true, costs: false }, NOW);
    assert.deepEqual([hidden.rows[0]!.cost, hidden.tied, hidden.rows[0]!.price], [undefined, undefined, 200]);
  });

  it('values dead stock at the current cost and reports unknown or uncounted pieces', async () => {
    const store = await newStore('https://dead-value.example');
    const item = (productId: number, quantity: number | null, cost: number | null) => ({
      productId, variationId: 0, productName: `کالا ${productId}`, name: '', quantity, status: quantity === null ? 'instock' : 'instock', image: '', cost,
    });
    await new SyncService(server.db).applyStock(store.id, stockBody.parse({
      snapshotAt: 1, done: true, items: [item(1, 4, 25), item(2, 3, null), item(3, null, 10)],
    }));
    const idle = new ClearanceService(server.db, new StockService(server.db));
    const found = await idle.clearance([{ ...store, stockAt: NOW }], 60, { amounts: true, costs: true }, NOW);
    assert.equal(found.tied, 100);
    assert.equal(found.estimatedTied, 0);
    assert.equal(found.unknownCost, 1);
    assert.equal(found.uncounted, 1);
    assert.deepEqual(found.rows.map((r) => [r.product, r.tied, r.costSource, r.estimated]), [
      ['کالا 1', 100, 'stock', undefined], ['کالا 2', undefined, undefined, undefined], ['کالا 3', undefined, 'stock', undefined],
    ]);
  });
});

describe('cash on hand', () => {
  it('counts what gateways have handed over, what they still owe, payments, and what is left as profit', async () => {
    const store = await newStore('https://cash.example', { gatewayFees: [
      { gateway: 'قسطی', percent: 10, tax: 1, stages: [{ share: 50, months: 1, day: 10 }, { share: 50, months: 2, day: 10 }] },
    ] });
    await load(store, [
      // 24 Azar: half is paid on 10 Dey (31 Dec) and half on 10 Bahman.
      { id: 1, paid: at(15), payment: 'قسطی', lines: [{ product: 1, name: 'مانتو', total: 1000, quantity: 1, cost: 600 }] },
      { id: 2, paid: at(28), shipping: 30, lines: [{ product: 2, name: 'شال', total: 500, quantity: 1 }] },
    ]);
    const entry = { workspaceId: workspace, currency: 'IRT' };
    await server.db.insert(expenses).values([
      { ...entry, title: 'اجاره', amount: '100', kind: 'expense', monthly: true, date: '2026-11-05' },
      { ...entry, title: 'پارچه', amount: '2000', currency: 'IRR', kind: 'purchase', date: '2026-12-10' },
      { ...entry, title: 'پیش از شروع', amount: '50', kind: 'expense', date: '2026-11-01' },
    ]);
    const cash = new CashService(server.db, new ProfitService(server.db, services().report));
    const r = await cash.report(workspace, [store], '2026-12-01', 'all', 'IRT', NOW);
    assert.equal(r.received, 445 + 530);
    assert.equal(r.pending, 445);
    assert.deepEqual(r.spent, { expenses: 100, purchases: 200, other: 0, added: 0 });
    assert.equal(r.cash, 675);
    assert.deepEqual(r.months.slice(0, 2).map((m) => [m.from, m.incoming, m.outgoing, m.balance]),
      [['2026-12-22', 0, 100, 575], ['2027-01-21', 445, 100, 920]]);
    assert.deepEqual(r.gateways[0], {
      name: 'قسطی', settles: true, received: 445, pending: 445, kept: 110, next: { date: '2027-01-30', amount: 445 },
    });
    assert.deepEqual(r.profit, {
      period: 'all', from: '2026-12-01', to: '2026-12-31', sales: 1000, cost: 600, fee: 110, returned: 0,
      charged: 30, expenses: 100, chequeSales: 0, chequeCost: 0, chequeUnknown: 0, net: 220, unknownSales: 500,
    });
  });

  it('moves money for a cheque only once it clears, and counts sales and expenses paid by cheque', async () => {
    const [own] = await server.db.insert(workspaces).values({ name: 'چک', ownerId: (await server.db.select().from(users))[0]!.id }).returning();
    const store = await newStore('https://cheques.example');
    const c = { workspaceId: own!.id, currency: 'IRT', party: 'طرف', issued: '2026-12-05', due: '2026-12-20' };
    await server.db.insert(cheques).values([
      { ...c, direction: 'in', amount: '1000', cost: '600', status: 'cleared', statusOn: '2026-12-20' },
      { ...c, direction: 'in', amount: '300', due: '2027-02-01' },
      { ...c, direction: 'in', amount: '200', cost: '150', status: 'spent', statusOn: '2026-12-10', spentTo: 'بنک‌دار', spentKind: 'expense' },
      { ...c, direction: 'in', amount: '999', cost: '1', status: 'bounced', statusOn: '2026-12-20' },
      { ...c, direction: 'out', amount: '400', kind: 'purchase', status: 'cleared', statusOn: '2026-12-20' },
      { ...c, direction: 'out', amount: '50', kind: 'expense' },
    ]);
    const cash = new CashService(server.db, new ProfitService(server.db, services().report));
    const r = await cash.report(own!.id, [store], '2026-12-01', 'all', 'IRT', NOW);
    assert.equal(r.collected, 1000);
    assert.equal(r.cash, 600);
    assert.deepEqual(r.waiting, { in: 300, out: 50, overdue: 1 });
    // The overdue one is taken to move any day now, the other in its own month.
    assert.deepEqual(r.months.slice(0, 3).map((m) => [m.incoming, m.outgoing, m.balance]), [[0, 50, 550], [300, 0, 850], [0, 0, 850]]);
    const p = r.profit as Extract<typeof r.profit, { net: number }>;
    assert.deepEqual([p.chequeSales, p.chequeCost, p.chequeUnknown, p.expenses, p.net], [1200, 750, 300, 250, 200]);
  });

  it('writes the books by month: loans and drawings are not profit, what is bought on account is owed', async () => {
    const [own] = await server.db.insert(workspaces).values({ name: 'دفتر', ownerId: (await server.db.select().from(users))[0]!.id }).returning();
    const store = await newStore('https://books.example');
    await load(store, [{ id: 1, paid: at(15), lines: [{ product: 1, name: 'مانتو', total: 1000, quantity: 1, cost: 600 }] }]);
    const e = { workspaceId: own!.id, currency: 'IRT' };
    await server.db.insert(expenses).values([
      { ...e, title: 'اجاره', amount: '100', kind: 'expense', category: 'rent', date: '2026-12-25' },
      { ...e, title: 'وام', amount: '5000', kind: 'loan', date: '2026-12-02' },
      { ...e, title: 'برداشت', amount: '70', kind: 'draw', date: '2026-12-26' },
      // Bought on account in Azar: a cost of that month, though no money has moved.
      { ...e, title: 'تبلیغ', amount: '40', kind: 'expense', category: 'ads', date: '2026-12-03', due: '2026-12-13', party: 'آژانس' },
    ]);
    const cash = new CashService(server.db, new ProfitService(server.db, services().report));
    const r = await cash.books(own!.id, [store], '2026-12-01', 3, 'IRT', NOW);
    assert.deepEqual(r.months.map((m) => [m.from, m.to]), [['2026-12-22', '2026-12-31'], ['2026-12-01', '2026-12-21']]);
    const [dey, azar] = r.months;
    assert.deepEqual([dey!.statement.net, dey!.statement.byCategory], [-100, { rent: 100 }]);
    assert.deepEqual([azar!.statement.sales, azar!.statement.net, azar!.statement.byCategory], [1000, 360, { ads: 40 }]);
    assert.deepEqual([azar!.flow.opening, azar!.flow.by.gateway, azar!.flow.by.loan, azar!.flow.closing], [0, 1000, 5000, 6000]);
    assert.deepEqual([dey!.flow.opening, dey!.flow.by.expense, dey!.flow.by.draw, dey!.flow.closing], [6000, 100, 70, 5830]);
    assert.equal(r.ledger.at(-1)!.balance, 5830);
    assert.deepEqual(r.dues.payable, [{ date: '2026-12-13', title: 'نسیه به آژانس (تبلیغ)', amount: 40, days: -18 }]);
    const lines = statementLines([azar!.statement]);
    assert.equal(lines.at(-1)!.of(azar!.statement), lines.filter((l) => !l.strong).reduce((n, l) => n + l.of(azar!.statement), 0));
    const sheets = booksTables(r);
    assert.deepEqual(sheets.map((s) => s.name), ['سود و زیان', 'گردش وجوه نقد', 'طلب و بدهی', 'ریز هزینه‌ها', 'هزینه به تفکیک دسته',
      'ترازنامه', 'مالیات ارزش افزوده', 'طرف‌حساب‌ها', 'گردش طرف‌حساب‌ها', 'ارزش انبار', 'تطبیق درگاه', 'دفتر تراکنش‌ها']);
  });

  it('uses the store timezone for the cash day and for fixed offsets', async () => {
    const [own] = await server.db.insert(workspaces).values({
      name: 'زمان نقدی', ownerId: (await server.db.select().from(users))[0]!.id,
    }).returning();
    const clock = new Date('2026-12-30T20:45:00Z');
    const cash = new CashService(server.db, new ProfitService(server.db, services().report));
    let id = 0;
    for (const [timezone, expected] of [
      ['UTC', '2026-12-30'], ['-05:00', '2026-12-30'], ['+03:30', '2026-12-31'],
      ['Asia/Tehran', '2026-12-31'], ['America/New_York', '2026-12-30'],
    ] as const) {
      const [store] = await server.db.insert(stores).values({
        workspaceId: own!.id, name: `cash ${timezone}`, url: `https://cash-timezone-${id}.example`, currency: 'IRT', timezone,
      }).returning();
      await load(store, [{ id: ++id, paid: clock.toISOString(), lines: [{ product: 1, name: 'کالا', total: 1000, quantity: 1 }] }]);
      const found = await cash.report(own!.id, [store], '2026-12-01', 'all', 'IRT', clock);
      assert.equal(found.today, expected, timezone);
      assert.equal(found.received, 1000, `${timezone}: the order has already been received`);
      assert.equal(found.pending, 0, `${timezone}: no settlement is pending`);
      const books = await cash.books(own!.id, [store], '2026-12-01', 1, 'IRT', clock);
      assert.equal(books.today, expected, `${timezone}: the books use the same day`);
    }
  });

  it('uses each store day when a workspace has mixed timezones', async () => {
    const [own] = await server.db.insert(workspaces).values({
      name: 'زمان چند فروشگاه', ownerId: (await server.db.select().from(users))[0]!.id,
    }).returning();
    const clock = new Date('2026-12-30T20:45:00Z');
    const utc = await newStore('cash mixed UTC', { workspaceId: own!.id, timezone: 'UTC' });
    const tehran = await newStore('cash mixed Tehran', { workspaceId: own!.id, timezone: 'Asia/Tehran' });
    await load(utc, [{ id: 9001, paid: clock.toISOString(), lines: [{ product: 1, name: 'کالا', total: 1000, quantity: 1 }] }]);
    await load(tehran, [{ id: 9002, paid: clock.toISOString(), lines: [{ product: 1, name: 'کالا', total: 2000, quantity: 1 }] }]);
    const cash = new CashService(server.db, new ProfitService(server.db, services().report));
    const found = await cash.report(own!.id, [utc, tehran], '2026-12-01', 'all', 'IRT', clock);
    assert.equal(found.received, 3000, 'each order settles on its own store calendar day');
    assert.equal(found.pending, 0, 'the later Tehran day must not make its order pending');
  });

  it('repeats a monthly payment on its day, or the last day of a shorter month, until it is ended', () => {
    const last = dayNumber('2027-04-30');
    // 31 Shahrivar; Mehr onwards have 30 days.
    assert.deepEqual(payments({ date: '2026-09-22', monthly: true, until: '2026-11-25' }, last).map(isoDay),
      ['2026-09-22', '2026-10-22', '2026-11-21']);
  });
});

describe('books, second stage', () => {
  it('tells tax by season, accounts by name, the stock at cost, what is owned and owed, and what gateways really paid', async () => {
    const [own] = await server.db.insert(workspaces).values({ name: 'دوم', ownerId: (await server.db.select().from(users))[0]!.id, openings: { assets: 1000, loans: 300, currency: 'IRT' } }).returning();
    const store = await newStore('https://second.example');
    await load(store, [{ id: 1, paid: at(15), lines: [{ product: 1, name: 'مانتو', total: 1000, quantity: 1, cost: 600 }] }]);
    await new SyncService(server.db).applyStock(store.id, { snapshotAt: 1, done: true, items: ([[1, 3, null], [2, 2, 50], [3, 4, null]] as const)
      .map(([productId, quantity, cost]) => ({ productId, variationId: 0, productName: `کالا ${productId}`, name: '', quantity, status: 'instock', image: '', cost })) });
    const e = { workspaceId: own!.id, currency: 'IRT' };
    await server.db.insert(expenses).values([
      { ...e, title: 'پارچه', amount: '550', vat: '50', kind: 'purchase', date: '2026-12-03', due: '2027-01-10', party: 'احمدی' },
      { ...e, title: 'چرخ', amount: '220', vat: '20', kind: 'asset', date: '2026-12-04' },
    ]);
    await server.db.insert(cheques).values([
      { ...e, direction: 'out', amount: '100', party: 'احمدي', issued: '2026-12-05', due: '2027-02-01', kind: 'purchase' },
      { ...e, direction: 'in', amount: '440', vat: '40', cost: '200', party: 'بوتیک', issued: '2026-12-06', due: '2027-02-01' },
    ]);
    await server.db.insert(deposits).values({ ...e, gateway: 'درگاه', amount: '990', date: '2026-12-16' });
    const cash = new CashService(server.db, new ProfitService(server.db, services().report));
    const r = await cash.books(own!.id, [store], '2026-12-01', 3, 'IRT', NOW);
    // Azar is in autumn.
    assert.deepEqual(r.vat.seasons.at(-1), { year: 1405, season: 3, base: 1400, output: 40, input: 70, net: -30 });
    assert.deepEqual(r.months[1]!.statement.chequeSales, 400);
    const supplier = r.parties.find((p) => p.name === 'احمدی')!;
    assert.deepEqual([supplier.bought, supplier.owed, supplier.chequesOut, supplier.paid], [650, 550, 100, 0]);
    assert.equal(r.parties.find((p) => p.name === 'بوتیک')!.chequesIn, 440);
    // Product 1 is valued as it last sold, product 2 as the site says, product 3 not at all.
    assert.deepEqual([r.inventory.value, r.inventory.estimatedValue, r.inventory.unknownPieces], [1900, 1800, 4]);
    const sheet = r.balanceSheet;
    // Cash is 1000 from the gateway less 220 for the machine.
    assert.deepEqual(sheet.assets.map((l) => l.amount), [780, 0, 440, 1900, 1200, 30]);
    assert.deepEqual(sheet.liabilities.map((l) => l.amount), [550, 100, 0, 300]);
    assert.equal(sheet.equity, 4350 - 950);
    assert.deepEqual(r.reconciliation.gateways[0]!.months[1], { from: '2026-12-01', expected: 1000, actual: 990, difference: -10 });
  });
});

describe('books by gateway group', () => {
  it('splits sales, spending and what is owned by group, and the parts add up to the whole', async () => {
    const [own] = await server.db.insert(workspaces).values({ name: 'دسته', ownerId: (await server.db.select().from(users))[0]!.id }).returning();
    const paymentGroups = [{ name: 'آنلاین', gateways: ['درگاه'] }, { name: 'حضوری', gateways: ['کارتخوان'] }];
    const store = await newStore('https://by-gateway.example', { paymentGroups });
    await load(store, [
      { id: 1, paid: at(15), lines: [{ product: 1, name: 'مانتو', total: 1000, quantity: 1, cost: 600 }] },
      { id: 2, paid: at(16), payment: 'کارتخوان', lines: [{ product: 1, name: 'مانتو', total: 500, quantity: 1, cost: 300 }] },
    ]);
    const e = { workspaceId: own!.id, currency: 'IRT' };
    await server.db.insert(expenses).values([
      { ...e, title: 'تبلیغ', amount: '100', kind: 'expense', category: 'ads', date: '2026-12-04', channel: 'آنلاین' },
      { ...e, title: 'اجاره', amount: '50', kind: 'expense', category: 'rent', date: '2026-12-05' },
    ]);
    await server.db.insert(deposits).values({ ...e, gateway: 'کارتخوان', amount: '500', date: '2026-12-17' });
    const cash = new CashService(server.db, new ProfitService(server.db, services().report));
    const books = (channel?: string) => cash.books(own!.id, [store], '2026-12-01', 3, 'IRT', NOW, channel);
    const all = await books();
    assert.deepEqual(all.comparison.map((c) => [c.name, c.statement.sales, c.statement.net, c.sheet.equity]), [
      ['کل کسب‌وکار', 1500, 450, all.balanceSheet.equity], ['آنلاین', 1000, 300, 900], ['حضوری', 500, 200, 500],
      ['بدون دسته', 0, -50, all.balanceSheet.equity - 1400],
    ]);
    const online = await books('آنلاین');
    assert.equal(online.months[1]!.statement.net, 300);
    assert.equal(online.ledger.at(-1)!.balance, 900);
    assert.deepEqual([online.inventory.value, online.reconciliation.deposits.length], [all.inventory.value, 0]);
    assert.equal((await books('حضوری')).reconciliation.deposits.length, 1);
    const report = await cash.report(own!.id, [store], '2026-12-01', 'all', 'IRT', NOW, '');
    assert.deepEqual([report.cash, report.entries.map((x) => x.title), report.gateways], [-50, ['اجاره'], []]);
    assert.equal(booksTables(all)[0]!.name, 'مقایسهٔ دسته‌ها');

    // Renaming a group keeps what was filed under it.
    await renameChannels(server.db, { ...store, workspaceId: own!.id }, [{ name: 'سایت', gateways: ['درگاه'] }, paymentGroups[1]!]);
    assert.equal((await server.db.select().from(expenses).where(eq(expenses.workspaceId, own!.id))).find((x) => x.title === 'تبلیغ')!.channel, 'سایت');
  });
});
