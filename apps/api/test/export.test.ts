import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { stores } from '../src/db/schema.js';
import { toCsv, toXlsx } from '../src/reports/files.js';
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
    const bytes = new Uint8Array(await res.arrayBuffer());
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    const json = res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined;
    return { status: res.status, headers: res.headers, bytes, text, body: json };
  };
}

/** Every string of the workbook's cells and sheet names. */
const contents = (file: Uint8Array) => Object.entries(unzipSync(file))
  .filter(([name]) => name.endsWith('.xml')).map(([, data]) => strFromU8(data)).join('\n');

/** Money words and fields that a member without amounts must never receive. */
const MONEY = /netSales|amount|sales"|"total"|refunds|discount|averageOrder|shipping"|"tax"|"daily"|share|unallocated/i;
/** Distinctive amounts, so a leak is visible wherever it happens. */
const PRICE = 7_654_321;

describe('hidden amounts and exports', () => {
  it('keeps money from a restricted member and customers from everyone but the owner', async () => {
    const owner = client();
    await owner('POST', 'auth/register', { name: 'مالک', email: 'o@example.com', password: 'password123' });
    const w = `workspaces/${(await owner('GET', 'auth/me')).body.workspaces[0].id}`;
    const [store] = await server.db.insert(stores)
      .values({ workspaceId: w.split('/')[1]!, name: 'شعبه', url: 'x', timezone: 'Asia/Tehran' }).returning();
    const now = new Date().toISOString();
    await new SyncService(server.db).apply(store!.id, syncBody.parse({
      store: { name: 'شعبه', currency: 'IRT', timezone: 'Asia/Tehran', piiEnabled: true },
      snapshotAt: 1, deleted: [], pending: 0, importTotal: 0, importDone: 0,
      orders: [{
        id: 1, number: '1001', status: 'completed', currency: 'IRT', total: PRICE + 1111, totalTax: 0, shippingTotal: 1111,
        shippingTax: 0, discountTotal: 2222, feeTotal: 0, paymentMethod: '=cmd|calc', shippingMethod: 'پست', province: 'فارس',
        city: 'شیراز', customerKey: 'k', customer: { name: 'سارا احمدی', mobile: '09120000000', email: 's@example.com', address: 'کوچهٔ گل' },
        coupons: [{ code: 'x', discount: 2222 }], createdAt: now, paidAt: now,
        items: [{ id: 1, productId: 5, variationId: 0, name: 'گلدان', productName: 'گلدان', quantity: 3, total: PRICE, tax: 0, categories: [] }],
        refunds: [{ id: 9, createdAt: now, total: 3333, tax: 0, shipping: 0, items: [] }],
      }],
    }));

    const invite = async (email: string, sections: string[], hideAmounts: boolean) => {
      const member = client();
      const { token } = (await owner('POST', `${w}/invites`, { label: 'همکار', sections, allStores: true, hideAmounts })).body;
      await member('POST', 'auth/register', { name: 'همکار', email, password: 'password123' });
      await member('POST', 'invites/accept', { token });
      return member;
    };
    const all = ['overview', 'breakdown', 'time', 'export'];
    const clerk = await invite('clerk@example.com', all, true);
    const accountant = await invite('acc@example.com', ['export'], false);
    const viewer = await invite('view@example.com', ['overview'], false);
    assert.equal((await clerk('GET', 'auth/me')).body.workspaces.find((x: any) => x.role === 'member').hideAmounts, true);

    const secrets = [String(PRICE), String(PRICE + 1111), String((PRICE + 1111 - 3333)), '2222', '3333', '1111'];
    const s = `${w}/stores/${store!.id}`;
    const screens = [`${s}/report`, `${w}/stores/all/report`, `${s}/heatmap`, `${s}/occasions`,
      ...['product', 'category', 'province', 'city', 'payment', 'shipping', 'coupon'].map((by) => `${s}/breakdown?by=${by}`)];
    // The dashboard's gateway groups go through the same redaction.
    const grouping = { saleStatuses: ['completed'], displayUnit: null, paymentGroups: [{ name: 'آنلاین', gateways: ['=cmd|calc'] }] };
    assert.equal((await owner('PATCH', `${s}/settings`, grouping)).status, 200);
    assert.deepEqual((await clerk('GET', `${s}/report`)).body.paymentGroups,
      [{ key: 'group:آنلاین', name: 'آنلاین', quantity: 1, previousQuantity: 0, items: 3 }]);
    // Seeing the dashboard is enough: no access to the breakdown section is needed.
    assert.equal((await viewer('GET', `${s}/report`)).body.paymentGroups[0].amount, PRICE + 1111 - 3333);

    // The whole dashboard narrows to one group, or to what is in none; its own card then has nothing to compare.
    const online = (await viewer('GET', `${s}/report?channel=${encodeURIComponent('آنلاین')}`)).body;
    assert.deepEqual([online.channels, online.totals.orders, online.totals.total, online.paymentGroups],
      [['آنلاین'], 1, PRICE + 1111 - 3333, undefined]);
    // A monthly hope is measured against this month, and a warning turned off stays off.
    assert.deepEqual((await viewer('GET', `${s}/target`)).body, { month: null });
    assert.equal((await owner('PATCH', `${s}/settings`, { ...grouping, monthlyTarget: { amount: 1_000_000, currency: 'IRT' }, alerts: { off: ['silent'], delayedDays: 5 } })).status, 200);
    const hope = (await viewer('GET', `${s}/target`)).body.month;
    assert.ok(hope.target === 1_000_000 && hope.passed >= 1 && hope.length >= 29);
    assert.equal((await clerk('GET', `${s}/target`)).body.month.target, undefined);
    const settings = (await owner('GET', `${s}/settings`)).body;
    assert.deepEqual([settings.alerts, settings.monthlyTarget.amount], [{ off: ['silent'], delayedDays: 5 }, 1_000_000]);

    const rest = (await viewer('GET', `${s}/report?channel=`)).body;
    assert.deepEqual([rest.totals.orders, rest.totals.total], [0, 0]);

    for (const path of screens) {
      const res = await clerk('GET', path);
      assert.equal(res.status, 200, path);
      // Keys are checked apart from the method names that are row labels.
      assert.doesNotMatch(JSON.stringify(res.body, (key, value) => (key === 'name' || key === 'key' || key === 'by' ? undefined : value)), MONEY, path);
      for (const secret of secrets) assert.doesNotMatch(res.text, new RegExp(`[:,]${secret}[,}\\]]`), path);
    }
    assert.equal((await clerk('GET', `${s}/report`)).body.totals.orders, 1);
    assert.equal((await clerk('GET', `${s}/breakdown`)).body.rows[0].quantity, 3);

    for (const kind of ['report', 'orders']) {
      for (const format of ['csv', 'xlsx']) {
        const res = await clerk('GET', `${s}/export?kind=${kind}&format=${format}`);
        assert.equal(res.status, 200);
        const text = format === 'csv' ? res.text : contents(res.bytes);
        for (const secret of secrets.slice(0, 3)) assert.ok(!text.includes(secret), `${kind}.${format} shows ${secret}`);
        assert.ok(!/<v>(2222|3333|1111)<\/v>|,(2222|3333|1111)[,\r]/.test(text));
        assert.ok(!text.includes('تومان') && !text.includes('سارا') && !text.includes('09120000000'), `${kind}.${format}`);
      }
    }

    await owner('PATCH', `${s}/settings`, { ...grouping, groupsOnDashboard: false });
    assert.equal((await owner('GET', `${s}/report`)).body.paymentGroups, undefined);

    const mine = await owner('GET', `${s}/export?kind=orders&format=csv`);
    assert.match(mine.headers.get('content-disposition')!, /attachment; filename="ravand-orders-\d{4}-\d{2}-\d{2}\.csv"/);
    assert.equal(mine.text.charCodeAt(0), 0xfeff);
    assert.ok(mine.text.includes('سارا احمدی') && mine.text.includes('09120000000') && mine.text.includes(String(PRICE + 1111)));
    assert.ok(mine.text.includes("'=cmd|calc"), 'a formula is written as text');
    const book = contents((await owner('GET', `${s}/export?kind=orders&format=xlsx`)).bytes);
    assert.ok(book.includes('rightToLeft="1"') && book.includes('اقلام') && book.includes('گلدان') && book.includes(`<v>3333</v>`));
    assert.ok(!book.includes('<f>'), 'no formulas');

    const theirs = await accountant('GET', `${s}/export?kind=orders&format=csv`);
    assert.ok(theirs.text.includes(String(PRICE + 1111)) && !theirs.text.includes('سارا') && !theirs.text.includes('09120000000'));
    // The export right alone opens neither screens nor their numbers in a report file.
    assert.equal((await accountant('GET', `${s}/report`)).status, 403);
    assert.ok(!(await accountant('GET', `${s}/export?kind=report&format=csv`)).text.includes('گلدان'));
    assert.equal((await viewer('GET', `${s}/export?kind=orders&format=csv`)).status, 403);

    const report = (await owner('GET', `${s}/export?kind=report&format=csv`)).text;
    const totals = (await owner('GET', `${s}/report`)).body.totals;
    assert.ok(report.includes(`فروش خالص کالا (تومان),${totals.netSales},`));
    assert.ok(report.includes(`گلدان,,${PRICE},3,0,0,100`));
    assert.equal((await owner('GET', `${s}/export?kind=report&format=xlsx`)).status, 200);
  });

  it('writes long sheets whole and drops characters a workbook cannot hold', async () => {
    const rows = [['a', 'b'], ...Array.from({ length: 2500 }, (_, i) => [`<&"${i}\u0001`, i])];
    const xml = contents(await toXlsx([{ name: 'سفارش‌ها', rows }]));
    assert.equal(xml.match(/<row /g)!.length, 2501);
    assert.ok(xml.includes('&lt;&amp;&quot;2499</t>') && xml.includes('<v>2499</v>') && !xml.includes('\u0001'));
  });

  it('quotes CSV cells', async () => {
    assert.equal((await toCsv([{ name: 't', rows: [['a,b', 'c"d', -5, '-5', null]] }])).toString('utf8'), `\uFEFF"a,b","c""d",-5,'-5,\r\n`);
  });
});
