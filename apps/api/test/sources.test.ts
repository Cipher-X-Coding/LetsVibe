import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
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
});
