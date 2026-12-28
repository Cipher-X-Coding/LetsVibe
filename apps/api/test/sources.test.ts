import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { expenses, pushSubscriptions, stores, users, workspaces, cheques } from '../src/db/schema.js';
import { PushService, type Message } from '../src/push/push.service.js';
import { AlertService } from '../src/reports/alerts.service.js';
import { channelOf } from '../src/reports/channels.js';
import { ProfitService } from '../src/reports/profit.service.js';
import { ReportService } from '../src/reports/report.service.js';
import { SourceService } from '../src/reports/sources.service.js';
import { StockService } from '../src/reports/stock.service.js';
import { FollowupService } from '../src/followups/followups.service.js';
import { AccessService } from '../src/workspaces/access.js';
import { syncBody } from '../src/sync/payload.js';
import { SyncService } from '../src/sync/sync.service.js';
import { testDb } from './helpers.js';

let server: Awaited<ReturnType<typeof testDb>>;
let workspace: string;
let owner: string;
let store: typeof stores.$inferSelect;

const source = (type: string, name: string, campaign = '') => ({ type, name, medium: '', campaign });

before(async () => {
  server = await testDb();
  const [user] = await server.db.insert(users).values({ name: 'مالک', email: 'o@example.com' }).returning();
  const [row] = await server.db.insert(workspaces).values({ name: 'فضا', ownerId: user!.id }).returning();
  [owner, workspace] = [user!.id, row!.id];
  [store] = await server.db.insert(stores)
    .values({ workspaceId: workspace, name: 'فروشگاه', url: 'https://shop.test', currency: 'IRT', timezone: 'Asia/Tehran' }).returning() as [typeof stores.$inferSelect];
  const orders = [
    { id: 1, source: source('utm', 'instagram', 'yalda'), total: 100_000 },
    { id: 2, source: source('referral', 'l.instagram.com'), total: 50_000 },
    { id: 3, source: source('typein', '(direct)'), total: 30_000 },
    // An older plugin sends no source at all.
    { id: 4, total: 20_000 },
  ];
  await new SyncService(server.db).apply(store.id, syncBody.parse({
    store: { name: store.name, currency: 'IRT', timezone: 'Asia/Tehran', piiEnabled: false },
    snapshotAt: 1, deleted: [], pending: 0, importTotal: 0, importDone: 0,
    orders: orders.map((o) => ({
      id: o.id, number: String(o.id), status: 'completed', currency: 'IRT', total: o.total, totalTax: 0, shippingTotal: 0, shippingTax: 0,
      discountTotal: 0, feeTotal: 0, paymentMethod: 'درگاه', shippingMethod: 'پست', province: 'تهران', city: 'تهران', customerKey: '', customer: null,
      ...(o.source ? { source: o.source } : {}), coupons: [], createdAt: '2026-06-10T10:00:00Z', paidAt: '2026-06-10T10:00:00Z', refunds: [],
      items: [{ id: 1, productId: 1, variationId: 0, name: 'کالا', productName: '', quantity: 1, total: o.total, tax: 0, unitCost: o.total / 2, categories: [], attributes: [] }],
    })),
  }));
});
after(async () => { await server?.stop(); });

describe('channels', () => {
  it('groups what WooCommerce records', () => {
    assert.equal(channelOf(source('organic', 'google')).key, 'google');
    assert.equal(channelOf(source('referral', 't.me')).key, 'telegram');
    assert.equal(channelOf(source('typein', '(direct)')).key, 'direct');
    assert.equal(channelOf(source('admin', '')).key, 'manual');
    assert.equal(channelOf(source('referral', 'blog.example.com')).key, 'other:blog.example.com');
    assert.equal(channelOf(null).key, 'none');
  });

  it('sets advertising against what each way sold', async () => {
    const reports = new ReportService(server.db);
    await server.db.insert(expenses).values([
      { workspaceId: workspace, title: 'استوری', kind: 'expense', category: 'ads', source: 'instagram', amount: '40000', currency: 'IRT', date: '2026-06-05' },
      { workspaceId: workspace, title: 'کلیکی', kind: 'expense', category: 'ads', source: 'torob', amount: '10000', currency: 'IRT', date: '2026-06-06' },
      { workspaceId: workspace, title: 'بنر', kind: 'expense', category: 'ads', amount: '5000', currency: 'IRT', date: '2026-06-07' },
    ]);
    const data = await new SourceService(server.db, reports, new ProfitService(server.db, reports))
      .sources([store], { preset: 'custom', from: '2026-06-01', to: '2026-06-30', compare: 'previous' }, new Date('2026-07-01T12:00:00Z'), 'IRT', workspace);
    const row = (key: string) => data.rows.find((r) => r.key === key)!;
    assert.equal(data.orders, 4);
    assert.equal(data.known, 3);
    assert.deepEqual([row('instagram').orders, row('instagram').sales, row('instagram').profit, row('instagram').ad], [2, 150_000, 75_000, 40_000]);
    assert.deepEqual(row('instagram').campaigns.map((c) => [c.name, c.orders, c.sales]), [['yalda', 1, 100_000]]);
    assert.deepEqual([row('torob').orders, row('torob').ad], [0, 10_000]);
    assert.equal(data.unfiledAds, 5_000);
  });
});

describe('notifications', () => {
  const sent: Message[] = [];
  let push: PushService;
  const device = 'https://fcm.googleapis.com/fcm/send/one';

  before(async () => {
    const reports = new ReportService(server.db);
    const alerts = new AlertService(server.db, reports, new StockService(server.db), new FollowupService(server.db));
    push = new PushService(server.db, new AccessService(server.db), alerts, reports);
    push.deliver = async (_to, message) => { sent.push(message); };
    await server.db.insert(pushSubscriptions).values({ endpoint: device, workspaceId: workspace, userId: owner, p256dh: 'k', auth: 'a', kinds: ['cheque'] });
    await server.db.insert(cheques).values({ workspaceId: workspace, direction: 'out', party: 'پخش', amount: '500000', currency: 'IRT', issued: '2026-06-01', due: '2026-06-21' });
  });

  it('makes one key pair and keeps it', async () => {
    assert.equal((await push.keys()).publicKey, (await push.keys()).publicKey);
  });

  it('tells once about a live purchase without putting customer data on the phone', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/purchase';
    await server.db.insert(pushSubscriptions).values({
      endpoint, workspaceId: workspace, userId: owner, p256dh: 'k', auth: 'a', kinds: ['purchase'],
    });
    const order = {
      id: 9001, number: '9001', status: 'completed', currency: 'IRT', total: 125000,
      totalTax: 0, shippingTotal: 0, shippingTax: 0, discountTotal: 0, feeTotal: 0,
      paymentMethod: 'درگاه', shippingMethod: 'پست', province: 'تهران', city: 'تهران',
      customerKey: 'buyer', customer: { name: 'نام محرمانه', mobile: '09120000000', email: '', address: '' },
      coupons: [], createdAt: new Date().toISOString(), paidAt: new Date().toISOString(), items: [], refunds: [],
    };
    const sync = new SyncService(server.db);
    const body = syncBody.parse({
      store: { name: store.name, currency: store.currency, timezone: store.timezone, piiEnabled: true },
      snapshotAt: Date.now(), notify: [order.id], deleted: [], pending: 0, importTotal: 0, importDone: 0, orders: [order],
    });
    const ids = await sync.apply(store.id, body);
    assert.deepEqual(ids, [order.id]);
    sent.length = 0;
    await push.purchase(store.id, ids);
    await push.purchase(store.id, ids);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.sound, 'purchase');
    assert.ok(!JSON.stringify(sent[0]).includes('نام محرمانه'));
    assert.ok(!JSON.stringify(sent[0]).includes('09120000000'));
    sent.length = 0;
    await server.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  });

  it('tells of a cheque once, and not at night', async () => {
    await push.tick(new Date('2026-06-19T20:30:00Z'));
    assert.equal(sent.length, 0);
    await push.tick(new Date('2026-06-20T08:00:00Z'));
    await push.tick(new Date('2026-06-20T09:00:00Z'));
    assert.deepEqual(sent.map((m) => m.title), ['سررسید چک فردا']);
  });

  it('forgets a device the push service no longer knows', async () => {
    push.deliver = async () => { throw Object.assign(new Error('gone'), { statusCode: 410 }); };
    await server.db.insert(cheques).values({ workspaceId: workspace, direction: 'in', party: 'رضا', amount: '1000', currency: 'IRT', issued: '2026-06-01', due: '2026-06-20' });
    await push.tick(new Date('2026-06-20T10:00:00Z'));
    assert.equal((await server.db.select().from(pushSubscriptions)).length, 0);
  });

  it('uses the store zone for quiet hours and the due-day label', async () => {
    sent.length = 0;
    const delivered: string[] = [];
    push.deliver = async (to, message) => { delivered.push(to.endpoint); sent.push(message); };
    const waking = ['UTC', '-05:00', 'America/New_York'];
    const quiet = ['Asia/Tehran', '+03:30'];
    let id = 0;
    for (const timezone of [...waking, ...quiet]) {
      const [own] = await server.db.insert(workspaces).values({ name: `push ${timezone}`, ownerId: owner }).returning();
      await server.db.insert(stores).values({
        workspaceId: own!.id, name: `push ${timezone}`, url: `https://push-timezone-${id}.example`, currency: 'IRT', timezone,
      });
      const endpoint = `https://fcm.googleapis.com/fcm/send/timezone-${id++}`;
      await server.db.insert(pushSubscriptions).values({
        endpoint, workspaceId: own!.id, userId: owner, p256dh: 'k', auth: 'a', kinds: ['cheque'],
      });
      await server.db.insert(cheques).values({
        workspaceId: own!.id, direction: 'out', party: 'پخش', amount: '500000', currency: 'IRT', issued: '2026-12-01', due: '2026-12-31',
      });
    }
    await push.tick(new Date('2026-12-30T20:45:00Z'));
    assert.deepEqual(delivered.sort(), waking.map((_, i) => `https://fcm.googleapis.com/fcm/send/timezone-${i}`).sort());
    assert.deepEqual(sent.map((message) => message.title), waking.map(() => 'سررسید چک فردا'));
  });

  it('waits for each store in a mixed-timezone workspace', async () => {
    const [own] = await server.db.insert(workspaces).values({ name: 'push mixed', ownerId: owner }).returning();
    await server.db.insert(stores).values({
      workspaceId: own!.id, name: 'quiet store', url: 'https://push-quiet.test', currency: 'IRT', timezone: 'Asia/Tehran',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    }).returning();
    await server.db.insert(stores).values({
      workspaceId: own!.id, name: 'waking store', url: 'https://push-waking.test', currency: 'IRT', timezone: 'UTC',
      createdAt: new Date('2026-01-02T00:00:00Z'),
    }).returning();
    const endpoint = 'https://fcm.googleapis.com/fcm/send/mixed-timezones';
    await server.db.insert(pushSubscriptions).values({
      endpoint, workspaceId: own!.id, userId: owner, p256dh: 'k', auth: 'a', kinds: ['silent'],
    });
    const reports = new ReportService(server.db);
    const fakeAlerts = {
      alerts: async (list: (typeof stores.$inferSelect)[]) => ({
        since: '2026-12-30',
        alerts: list.map((s) => ({
          key: `${s.id}:silent`, store: s.id, storeName: s.name, level: 'bad' as const,
          title: 'data missing', detail: '', to: '/stores',
        })),
      }),
    } as unknown as AlertService;
    const mixedPush = new PushService(server.db, new AccessService(server.db), fakeAlerts, reports);
    const messages: Message[] = [];
    mixedPush.deliver = async (to, message) => { if (to.endpoint === endpoint) messages.push(message); };
    await mixedPush.tick(new Date('2026-12-30T20:45:00Z'));
    assert.deepEqual(messages.map((message) => message.title), ['data missing · waking store']);
  });
});
