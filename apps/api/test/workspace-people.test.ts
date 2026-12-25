import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { members, stores, workspacePeople } from '../src/db/schema.js';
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

const grant = { sections: ['overview', 'profit'], allStores: true, hideAmounts: false, storeIds: [] };

describe('opening gateway category', () => {
  it('is saved per store and only offered to viewers who may choose it', async () => {
    const owner = client();
    const identity = await register(owner, 'مالک دسته', 'opening-owner@example.com');
    const wid = identity.workspaceId;
    const [store] = await server.db.insert(stores).values({
      workspaceId: wid, name: 'شعبهٔ دسته', url: 'https://opening.example', currency: 'IRT', timezone: 'Asia/Tehran',
    }).returning();
    const path = `workspaces/${wid}`;
    const settingsPath = `${path}/stores/${store!.id}/settings`;
    const body = (defaultChannel: string | null, groupsOnDashboard = true) => ({
      saleStatuses: ['completed'], displayUnit: null, groupsOnDashboard, defaultChannel,
      paymentGroups: [{ name: 'آنلاین', gateways: ['درگاه'] }],
    });

    assert.equal((await owner('PATCH', settingsPath, body('ناموجود'))).status, 400);
    assert.equal((await owner('PATCH', settingsPath, body('آنلاین'))).status, 200);
    const saved = await owner('GET', settingsPath);
    assert.equal(saved.body.defaultChannel, 'آنلاین');
    assert.equal((await owner('GET', `${path}/dashboard/preferences`)).body.defaults[store!.id], 'آنلاین');
    assert.equal((await owner('GET', `${path}/dashboard/preferences`)).body.combinedDefault, 'آنلاین');

    const invitation = await owner('POST', `${path}/invites`, { ...grant, label: 'عضو دسته' });
    assert.equal(invitation.status, 201, invitation.text);
    const member = client();
    await register(member, 'عضو دسته', 'opening-member@example.com');
    assert.equal((await member('POST', 'invites/accept', { token: invitation.body.token })).status, 200);
    assert.equal((await member('GET', `${path}/dashboard/preferences`)).body.defaults[store!.id], 'آنلاین');

    // Without breakdown access, hiding the group cards also hides the opening
    // choice; the owner keeps their own saved choice.
    assert.equal((await owner('PATCH', settingsPath, body('آنلاین', false))).status, 200);
    assert.equal((await owner('GET', `${path}/dashboard/preferences`)).body.defaults[store!.id], 'آنلاین');
    assert.equal((await member('GET', `${path}/dashboard/preferences`)).body.defaults[store!.id], '*');

    assert.equal((await owner('PATCH', settingsPath, body(null))).status, 200);
    assert.equal((await owner('GET', `${path}/dashboard/preferences`)).body.defaults[store!.id], '*');
    assert.equal((await owner('PATCH', settingsPath, body(''))).status, 200);
    assert.equal((await owner('GET', `${path}/dashboard/preferences`)).body.defaults[store!.id], '');
    assert.equal((await owner('PATCH', settingsPath, body('*'))).status, 200);
    assert.equal((await owner('GET', `${path}/dashboard/preferences`)).body.defaults[store!.id], '*');
  });
});

describe('predefined people and invitations', () => {
  it('allocates a pending person immediately, then links the same person on acceptance', async () => {
    const owner = client();
    const identity = await register(owner, 'مالک افراد', 'people-owner@example.com');
    const wid = identity.workspaceId;
    const [store] = await server.db.insert(stores).values({
      workspaceId: wid, name: 'شعبهٔ افراد', url: 'https://people.example', currency: 'IRT', timezone: 'Asia/Tehran',
    }).returning();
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
        refunds: [],
      }],
    }));
    const path = `workspaces/${wid}`;
    const settingsPath = `${path}/stores/${store!.id}/settings`;

    const made = await owner('POST', `${path}/people`, { name: 'نفر معرفی‌شده' });
    assert.equal(made.status, 201, made.text);
    const personId = made.body.personId as string;
    const invitation = await owner('POST', `${path}/invites`, { ...grant, label: 'نفر معرفی‌شده', personId });
    assert.equal(invitation.status, 201, invitation.text);
    assert.equal(invitation.body.personId, personId);

    const settings = await owner('GET', settingsPath);
    assert.equal(settings.status, 200, settings.text);
    const pending = settings.body.sharePeople.find((person: any) => person.personId === personId);
    assert.equal(pending.role, 'invitee');
    assert.equal(pending.status, 'pending');
    assert.ok(!settings.body.dashboardPeople.some((person: any) => person.personId === personId));
    assert.equal((await server.db.select().from(members).where(eq(members.workspaceId, wid))).length, 0);

    const save = await owner('PATCH', settingsPath, {
      saleStatuses: ['completed'], displayUnit: null,
      paymentGroups: [{ name: 'آنلاین', gateways: ['درگاه'], shares: [{ personId, basis: 'sales', percent: 100 }] }],
    });
    assert.equal(save.status, 200, save.text);
    const report = await owner('GET', `${settingsPath.replace('/settings', '')}/report`);
    assert.equal(report.status, 200, report.text);
    assert.equal(report.body.memberShares.length, 1);
    assert.equal(report.body.memberShares[0].personId, personId);
    assert.equal(report.body.memberShares[0].userId, null);
    assert.equal(report.body.memberShares[0].role, 'invitee');
    assert.equal(report.body.memberShares[0].status, 'pending');
    assert.equal(report.body.memberShares[0].amount, 1_000);

    const guest = client();
    await register(guest, 'نفر معرفی‌شده', 'people-guest@example.com');
    assert.equal((await guest('POST', 'invites/accept', { token: invitation.body.token })).status, 200);
    const me = await guest('GET', 'auth/me');
    const userId = me.body.user.id as string;
    const linked = await server.db.select().from(workspacePeople).where(eq(workspacePeople.id, personId));
    assert.equal(linked[0]!.userId, userId);
    const afterJoin = await owner('GET', settingsPath);
    const joined = afterJoin.body.sharePeople.find((person: any) => person.personId === personId);
    assert.equal(joined.role, 'member');
    assert.equal(joined.status, 'joined');
    assert.equal(joined.userId, userId);
    assert.equal((await owner('GET', `${settingsPath.replace('/settings', '')}/report`)).body.memberShares[0].userId, userId);

    // The old user reference and the new person reference are the same person,
    // not two people who can each receive half of the split.
    const duplicate = await owner('PATCH', settingsPath, {
      saleStatuses: ['completed'], displayUnit: null,
      paymentGroups: [{ name: 'آنلاین', gateways: ['درگاه'], shares: [
        { userId, basis: 'sales', percent: 50 }, { personId, basis: 'sales', percent: 50 },
      ] }],
    });
    assert.equal(duplicate.status, 400, duplicate.text);
  });

  it('revokes a link without deleting the named person', async () => {
    const owner = client();
    const identity = await register(owner, 'مالک لغو', 'revoke-person-owner@example.com');
    const path = `workspaces/${identity.workspaceId}`;
    const made = await owner('POST', `${path}/people`, { name: 'شخص بدون لینک' });
    const personId = made.body.personId as string;
    const invitation = await owner('POST', `${path}/invites`, { ...grant, label: 'شخص بدون لینک', personId });
    const duplicate = await owner('POST', `${path}/invites`, { ...grant, label: 'شخص بدون لینک', personId });
    assert.equal(duplicate.status, 409, duplicate.text);
    const invites = await owner('GET', `${path}/invites`);
    const row = invites.body.find((invite: any) => invite.personId === personId);
    assert.ok(row);
    assert.equal((await owner('DELETE', `${path}/invites/${row.id}`)).status, 200);
    const people = await owner('GET', `${path}/people`);
    assert.equal(people.body.find((person: any) => person.personId === personId).userId, null);
    const guest = client();
    await register(guest, 'شخص بدون لینک', 'revoke-person-guest@example.com');
    assert.equal((await guest('POST', 'invites/accept', { token: invitation.body.token })).status, 404);
  });
});
