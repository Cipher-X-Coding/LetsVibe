import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { Db } from '../src/db/db.js';
import { dashboardPreferences, invites, otpCodes, pushSubscriptions, stores, users, workspaces } from '../src/db/schema.js';
import { DASHBOARD_WIDGETS } from '../src/reports/dashboard-preferences.js';
import { testDb } from './helpers.js';

let server: Awaited<ReturnType<typeof testDb>>;
let db: Db;
let app: Awaited<ReturnType<typeof createApp>>;
let limited: Awaited<ReturnType<typeof createApp>>;
let base: string;

before(async () => {
  server = await testDb();
  db = server.db;
  app = await createApp(loadConfig({ OTP_DEV_ECHO: 'true' }), db, { rateLimit: false, log: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});

after(async () => {
  await app?.close();
  await limited?.close();
  await server?.stop();
});

/** A minimal browser: keeps its own session cookie. */
function client() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = { 'x-ravand': '1' }) => {
    const res = await fetch(`${base}/api/${path}`, {
      method,
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    return { status: res.status, body: await res.json() as any, setCookie: set };
  };
}

async function signup(email: string) {
  const c = client();
  const res = await c('POST', 'auth/register', { name: 'کاربر', email, password: 'password123' });
  assert.equal(res.status, 201);
  const me = await c('GET', 'auth/me');
  return { c, workspace: me.body.workspaces[0].id as string, userId: me.body.user.id as string };
}

describe('email and password', () => {
  it('registers, creates an owned workspace, hashes the password', async () => {
    const c = client();
    const res = await c('POST', 'auth/register', { name: 'سارا', email: ' Sara@Example.com ', password: 'password123' });
    assert.equal(res.status, 201);
    assert.match(res.setCookie!, /HttpOnly/);
    assert.match(res.setCookie!, /SameSite=Lax/);
    const me = await c('GET', 'auth/me');
    assert.equal(me.body.user.email, 'sara@example.com');
    assert.equal(me.body.workspaces[0].role, 'owner');
    const [row] = await db.select().from(users).where(eq(users.email, 'sara@example.com'));
    assert.match(row!.passwordHash!, /^\$argon2id\$/);
  });

  it('rejects duplicates and invalid input', async () => {
    const c = client();
    const dup = { name: 'سارا', email: 'sara@example.com', password: 'password123' };
    assert.equal((await c('POST', 'auth/register', dup)).status, 409);
    assert.equal((await c('POST', 'auth/register', { ...dup, email: 'x' })).status, 400);
    assert.equal((await c('POST', 'auth/register', { ...dup, email: 'a@b.co', password: 'short' })).status, 400);
    assert.equal((await c('POST', 'auth/register')).status, 400);
  });

  it('logs in and out; a logged-out cookie stops working', async () => {
    const c = client();
    assert.equal((await c('POST', 'auth/login', { email: 'sara@example.com', password: 'wrong-pass' })).status, 401);
    assert.equal((await c('POST', 'auth/login', { email: 'no@example.com', password: 'wrong-pass' })).status, 401);
    const ok = await c('POST', 'auth/login', { email: 'sara@example.com', password: 'password123' });
    assert.equal(ok.status, 200);
    const saved = ok.setCookie!.split(';')[0]!;
    await c('POST', 'auth/logout');
    const replay = await fetch(`${base}/api/auth/me`, { headers: { cookie: saved } });
    assert.equal(replay.status, 401);
  });

  it('refuses state-changing requests without the CSRF header', async () => {
    const res = await client()('POST', 'auth/login', { email: 'sara@example.com', password: 'password123' }, {});
    assert.equal(res.status, 403);
  });
});

describe('mobile code', () => {
  it('signs up a new number, accepting Persian digits, and the code works once', async () => {
    const c = client();
    const sent = await c('POST', 'auth/otp/request', { mobile: '۰۹۱۲۱۲۳۴۵۶۷' });
    assert.equal(sent.status, 200);
    const input = { mobile: '+989121234567', code: sent.body.devCode };
    assert.deepEqual((await c('POST', 'auth/otp/verify', input)).body, { needsName: true });
    assert.equal((await c('POST', 'auth/otp/verify', { ...input, name: 'علی' })).status, 200);
    assert.equal((await c('GET', 'auth/me')).body.user.mobile, '09121234567');
    assert.equal((await c('POST', 'auth/otp/verify', { ...input, name: 'علی' })).status, 400);
  });

  it('enforces the resend delay', async () => {
    const c = client();
    assert.equal((await c('POST', 'auth/otp/request', { mobile: '09120000001' })).status, 200);
    assert.equal((await c('POST', 'auth/otp/request', { mobile: '09120000001' })).status, 429);
  });

  it('locks a code after five wrong attempts and rejects expired codes', async () => {
    const c = client();
    const { body } = await c('POST', 'auth/otp/request', { mobile: '09120000002' });
    const wrong = body.devCode === '00000' ? '11111' : '00000';
    for (let i = 0; i < 5; i++) {
      assert.equal((await c('POST', 'auth/otp/verify', { mobile: '09120000002', code: wrong })).status, 400);
    }
    const right = { mobile: '09120000002', code: body.devCode, name: 'نام' };
    assert.equal((await c('POST', 'auth/otp/verify', right)).status, 400);

    const next = await c('POST', 'auth/otp/request', { mobile: '09120000003' });
    await db.update(otpCodes).set({ expiresAt: new Date(0) }).where(eq(otpCodes.mobile, '09120000003'));
    const expired = { mobile: '09120000003', code: next.body.devCode, name: 'نام' };
    assert.equal((await c('POST', 'auth/otp/verify', expired)).status, 400);
  });

  it('lets an email user add a mobile, but not one owned by someone else', async () => {
    const { c } = await signup('link@example.com');
    const taken = await db.select().from(users).where(eq(users.mobile, '09121234567'));
    assert.equal(taken.length, 1);
    await db.delete(otpCodes);
    const a = await c('POST', 'me/mobile/request', { mobile: '09121234567' });
    assert.equal((await c('POST', 'me/mobile/verify', { mobile: '09121234567', code: a.body.devCode })).status, 409);
    const b = await c('POST', 'me/mobile/request', { mobile: '09120000004' });
    assert.equal((await c('POST', 'me/mobile/verify', { mobile: '09120000004', code: b.body.devCode })).status, 200);
  });
});

describe('invites and access', () => {
  it('grants only the chosen stores and sections, once', async () => {
    const owner = await signup('owner@example.com');
    const other = await signup('other@example.com');
    const [a] = await db.insert(stores).values({ workspaceId: owner.workspace, name: 'A', url: 'https://a.test' }).returning();
    await db.insert(stores).values({ workspaceId: owner.workspace, name: 'B', url: 'https://b.test' });
    const [foreign] = await db.insert(stores).values({ workspaceId: other.workspace, name: 'C', url: 'https://c.test' }).returning();
    const path = `workspaces/${owner.workspace}`;
    const grant = { label: 'حسابدار', sections: ['overview'], allStores: false, storeIds: [a!.id] };

    assert.equal((await owner.c('POST', `${path}/invites`, { ...grant, storeIds: [foreign!.id] })).status, 400);
    const { token } = (await owner.c('POST', `${path}/invites`, grant)).body;
    assert.equal((await client()('POST', 'invites/preview', { token })).status, 200);
    assert.equal((await client()('POST', 'invites/accept', { token })).status, 401);
    assert.equal((await owner.c('POST', 'invites/accept', { token })).status, 409);

    const member = await signup('member@example.com');
    assert.equal((await member.c('GET', `${path}/stores`)).status, 404);
    assert.equal((await member.c('POST', 'invites/accept', { token })).status, 200);
    assert.deepEqual((await member.c('GET', `${path}/stores`)).body.map((s: any) => s.name), ['A']);
    assert.equal((await other.c('POST', 'invites/accept', { token })).status, 404);

    // A member cannot manage people.
    assert.equal((await member.c('GET', `${path}/members`)).status, 403);
    assert.equal((await member.c('POST', `${path}/invites`, grant)).status, 403);
    // An outsider sees nothing.
    assert.equal((await other.c('GET', `${path}/stores`)).status, 404);
    assert.equal((await other.c('GET', `${path}/members`)).status, 404);

    const patch = { sections: ['overview', 'export'], allStores: true };
    assert.equal((await owner.c('PATCH', `${path}/members/${member.userId}`, patch)).status, 200);
    assert.equal((await member.c('GET', `${path}/stores`)).body.length, 2);

    // The cash is for those who see profit, and it is the whole business's.
    assert.equal((await member.c('GET', `${path}/cash`)).status, 403);
    await owner.c('PATCH', `${path}/members/${member.userId}`, { sections: ['profit'], allStores: false, storeIds: [a!.id] });
    assert.equal((await member.c('GET', `${path}/cash`)).status, 403);
    await owner.c('PATCH', `${path}/members/${member.userId}`, { sections: ['profit'], allStores: true });
    assert.equal((await member.c('GET', `${path}/cash`)).body.since, null);
    assert.equal((await member.c('PUT', `${path}/cash/start`, { since: '2026-01-01' })).status, 200);
    const rent = { title: 'اجاره', amount: 500, kind: 'expense', monthly: true, date: '2026-02-01' };
    assert.equal((await member.c('POST', `${path}/cash/entries`, rent)).status, 200);
    const [saved] = (await member.c('GET', `${path}/cash`)).body.entries;
    assert.equal(saved.title, 'اجاره');
    assert.equal((await other.c('DELETE', `${path}/cash/entries/${saved.id}`)).status, 404);
    assert.equal((await member.c('PATCH', `${path}/cash/entries/${saved.id}`, { until: '2026-03-01' })).status, 200);
    assert.equal((await member.c('DELETE', `${path}/cash/entries/${saved.id}`)).status, 200);
    const taken = { direction: 'in', amount: 900, party: 'آقای رضایی', issued: '2026-03-01', due: '2026-04-01' };
    assert.equal((await member.c('POST', `${path}/cash/cheques`, { ...taken, direction: 'out' })).status, 400);
    assert.equal((await member.c('POST', `${path}/cash/cheques`, taken)).status, 200);
    const [held] = (await member.c('GET', `${path}/cash`)).body.cheques;
    assert.equal((await other.c('PATCH', `${path}/cash/cheques/${held.id}`, { status: 'cleared' })).status, 404);
    assert.equal((await member.c('PATCH', `${path}/cash/cheques/${held.id}`, { status: 'spent' })).status, 400);
    assert.equal((await member.c('PATCH', `${path}/cash/cheques/${held.id}`, { status: 'cleared' })).status, 200);
    const after = (await member.c('GET', `${path}/cash`)).body;
    assert.deepEqual([after.cash, after.cheques[0].statusOn], [900, '2026-04-01']);
    assert.equal((await member.c('DELETE', `${path}/cash/cheques/${held.id}`)).status, 200);
    const bought = { title: 'پارچه', amount: 300, kind: 'purchase', monthly: false, date: '2026-03-01', due: '2026-05-01', party: 'احمدی' };
    assert.equal((await member.c('POST', `${path}/cash/entries`, { ...bought, party: '' })).status, 400);
    assert.equal((await member.c('POST', `${path}/cash/entries`, bought)).status, 200);
    const [owedRow] = (await member.c('GET', `${path}/cash`)).body.entries;
    // Part by cheque leaves the rest owed and moves no cash yet.
    assert.equal((await member.c('POST', `${path}/cash/entries/${owedRow.id}/pay`, { method: 'cheque', amount: 100, due: '2027-01-01' })).status, 200);
    assert.equal((await member.c('POST', `${path}/cash/entries/${owedRow.id}/pay`, { method: 'cash', amount: 999 })).status, 400);
    const split = (await member.c('GET', `${path}/cash`)).body;
    assert.deepEqual(split.entries.map((x: any) => [x.amount, !!x.paidOn]).sort(), [[100, true], [200, false]]);
    assert.deepEqual([split.cash, split.cheques[0].kind, split.cheques[0].amount], [0, 'settlement', 100]);
    assert.equal((await member.c('POST', `${path}/cash/entries/${owedRow.id}/pay`, { method: 'cash' })).status, 200);
    assert.equal((await member.c('GET', `${path}/cash`)).body.cash, -200);
    const books = await member.c('GET', `${path}/cash/books?months=3`);
    assert.equal(books.status, 200);
    assert.equal(books.body.months.length, 3);
    // Downloading needs the export section as well.
    assert.equal((await member.c('GET', `${path}/cash/books/export`)).status, 403);
    assert.equal((await owner.c('PATCH', `${path}/stores/${a!.id}/settings`,
      { saleStatuses: ['completed'], displayUnit: null, gatewayFees: [{ gateway: 'قسطی', percent: 7, stages: [{ share: 60, months: 1, day: 10 }] }] })).status, 400);
    assert.equal((await owner.c('DELETE', `${path}/members/${member.userId}`)).status, 200);
    assert.equal((await member.c('GET', `${path}/stores`)).status, 404);
  });

  it('rejects expired and revoked links', async () => {
    const owner = await signup('owner2@example.com');
    const guest = await signup('guest2@example.com');
    const path = `workspaces/${owner.workspace}/invites`;
    const grant = { label: 'مهمان', sections: ['overview'], allStores: true };
    const expired = (await owner.c('POST', path, grant)).body.token;
    await db.update(invites).set({ expiresAt: new Date(0) }).where(eq(invites.workspaceId, owner.workspace));
    assert.equal((await guest.c('POST', 'invites/accept', { token: expired })).status, 404);
    const revoked = (await owner.c('POST', path, grant)).body.token;
    const [row] = (await owner.c('GET', path)).body;
    await owner.c('DELETE', `${path}/${row.id}`);
    assert.equal((await guest.c('POST', 'invites/accept', { token: revoked })).status, 404);
  });
});

describe('sign-in disabled', () => {
  it('serves one shared demo user without a cookie, but never in production', async () => {
    const open = await createApp(loadConfig({ AUTH_DISABLED: 'true' }), db, { rateLimit: false, log: false });
    await open.listen(0, '127.0.0.1');
    try {
      const url = `${await open.getUrl()}/api/auth/me`;
      const [a, b] = await Promise.all([fetch(url), fetch(url)]);
      const [first, second] = [await a.json() as any, await b.json() as any];
      assert.equal(first.authDisabled, true);
      assert.equal(first.user.id, second.user.id);
      assert.equal(first.workspaces.length, 1);
    } finally {
      await open.close();
    }
    assert.equal((await fetch(`${base}/api/auth/me`)).status, 401);
    const prod = { NODE_ENV: 'production', DATABASE_URL: 'x', APP_SECRET: 'x'.repeat(32) };
    assert.throws(() => loadConfig({ ...prod, AUTH_DISABLED: 'true' }), /AUTH_DISABLED/);
  });
});

describe('hardening', () => {
  it('rate limits repeated logins', async () => {
    limited = await createApp(loadConfig({}), db, { rateLimit: true, log: false });
    await limited.listen(0, '127.0.0.1');
    const url = `${await limited.getUrl()}/api/auth/login`;
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await fetch(url, {
        method: 'POST', headers: { 'x-ravand': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'sara@example.com', password: 'wrong-pass' }),
      });
      statuses.push(res.status);
    }
    assert.ok(statuses.includes(429), statuses.join());
  });

  it('cannot send codes without the development echo, and refuses it in production', async () => {
    const url = `${await limited.getUrl()}/api/auth/otp/request`;
    const res = await fetch(url, {
      method: 'POST', headers: { 'x-ravand': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ mobile: '09129999999' }),
    });
    assert.equal(res.status, 503);
    assert.throws(() => loadConfig({ NODE_ENV: 'production', OTP_DEV_ECHO: 'true', DATABASE_URL: 'x', APP_SECRET: 'x'.repeat(32) }));
    assert.throws(() => loadConfig({ NODE_ENV: 'production' }));
  });
});

describe('customer list', () => {
  it('is for the owner alone, and a member who may not see amounts gets no money', async () => {
    const owner = await signup('list-owner@example.com');
    await db.insert(stores).values({ workspaceId: owner.workspace, name: 's', url: 'https://list.example', currency: 'IRT', timezone: 'Asia/Tehran' });
    const { body } = await owner.c('POST', `workspaces/${owner.workspace}/invites`, { label: 'همکار', sections: ['breakdown', 'export'], allStores: true, hideAmounts: true });
    const member = client();
    assert.equal((await member('POST', 'auth/register', { name: 'همکار', email: 'list-member@example.com', password: 'password123', invite: body.token })).status, 201);
    const base = `workspaces/${owner.workspace}/stores/all`;
    const seen = await member('GET', `${base}/customers`);
    assert.equal(seen.status, 200);
    assert.ok(!/sales/i.test(JSON.stringify(seen.body)));
    assert.deepEqual(seen.body.ltv, { customers: 0, top: [] });
    assert.deepEqual(seen.body.rfm.bands, []);
    assert.ok(!('monetary' in seen.body.rfm.average));
    assert.ok(!('monetary' in seen.body.rfm.distribution));
    assert.equal((await member('GET', `${base}/customers/export?segment=loyal`)).status, 403);
    assert.equal((await client()('GET', `${base}/customers`)).status, 401);
  });
});

describe('profit', () => {
  it('needs its own permission, and sight of amounts', async () => {
    const owner = await signup('profit-owner@example.com');
    await db.insert(stores).values({ workspaceId: owner.workspace, name: 's', url: 'https://profit-access.example', currency: 'IRT', timezone: 'Asia/Tehran' });
    const join = async (email: string, sections: string[], hideAmounts: boolean) => {
      const { body } = await owner.c('POST', `workspaces/${owner.workspace}/invites`, { label: 'همکار', sections, allStores: true, hideAmounts });
      const member = client();
      assert.equal((await member('POST', 'auth/register', { name: 'همکار', email, password: 'password123', invite: body.token })).status, 201);
      return (await member('GET', `workspaces/${owner.workspace}/stores/all/profit`)).status;
    };
    assert.equal((await owner.c('GET', `workspaces/${owner.workspace}/stores/all/profit`)).status, 200);
    assert.equal(await join('profit-none@example.com', ['overview', 'breakdown'], false), 403);
    assert.equal(await join('profit-hidden@example.com', ['profit'], true), 403);
    assert.equal(await join('profit-yes@example.com', ['profit'], false), 200);
  });
});

describe('search', () => {
  it('shows people only to those granted it, and only in their own stores', async () => {
    const owner = await signup('search-owner@example.com');
    const [store] = await db.insert(stores).values({ workspaceId: owner.workspace, name: 's', url: 'https://search-access.example', currency: 'IRT', timezone: 'Asia/Tehran' }).returning();
    const { body } = await owner.c('POST', `workspaces/${owner.workspace}/invites`, { label: 'همکار', sections: ['overview'], allStores: true, hideAmounts: false });
    const member = client();
    await member('POST', 'auth/register', { name: 'همکار', email: 'search-member@example.com', password: 'password123', invite: body.token });
    const open = (c: typeof member) => c('GET', `workspaces/${owner.workspace}/search/item?kind=order&store=${store!.id}&id=1`);
    assert.equal((await open(member)).status, 403);
    assert.equal((await open(owner.c)).status, 404);
    assert.equal((await member('GET', `workspaces/${owner.workspace}/search?q=ab`)).status, 200);
    const followups = (c: typeof member) => c('GET', `workspaces/${owner.workspace}/stores/all/followups`);
    assert.equal((await followups(member)).status, 403);
    assert.equal((await followups(owner.c)).status, 200);
    const marks = `workspaces/${owner.workspace}/stores/${store!.id}/followups`;
    assert.equal((await owner.c('POST', marks, { person: '9120000000' })).status, 200);
    assert.equal((await owner.c('DELETE', `${marks}/9120000000`)).status, 200);
    const stranger = await signup('search-stranger@example.com');
    assert.equal((await stranger.c('GET', `workspaces/${owner.workspace}/search?q=ab`)).status, 404);
  });
});

describe('account security', () => {
  const signIn = async (email: string, password: string) => {
    const c = client();
    return { c, status: (await c('POST', 'auth/login', { email, password })).status };
  };

  it('changes the password with the current one and signs other devices out', async () => {
    const email = 'change@example.com';
    const { c } = await signup(email);
    const other = await signIn(email, 'password123');
    assert.equal((await c('POST', 'me/password', { current: 'wrong-password', password: 'new-password' })).status, 400);
    assert.equal((await other.c('GET', 'auth/me')).status, 200);
    assert.equal((await c('POST', 'me/password', { current: 'password123', password: 'new-password' })).status, 200);
    assert.equal((await c('GET', 'auth/me')).status, 200);
    assert.equal((await other.c('GET', 'auth/me')).status, 401);
    assert.equal((await signIn(email, 'password123')).status, 401);
    assert.equal((await signIn(email, 'new-password')).status, 200);
  });

  it('can sign every other device out, and only its own account', async () => {
    const { c } = await signup('devices@example.com');
    const other = await signIn('devices@example.com', 'password123');
    const stranger = await signup('bystander@example.com');
    assert.equal((await c('POST', 'me/sessions/end-others')).status, 200);
    assert.equal((await c('GET', 'auth/me')).status, 200);
    assert.equal((await other.c('GET', 'auth/me')).status, 401);
    assert.equal((await stranger.c('GET', 'auth/me')).status, 200);
  });
});

describe('push device removal', () => {
  it('removes this browser in every workspace without touching another user or device', async () => {
    const owner = await signup('push-owner@example.com');
    const other = await signup('push-other@example.com');
    const [second] = await db.insert(workspaces).values({ name: 'فضای دوم', ownerId: owner.userId }).returning();
    const [otherSecond] = await db.insert(workspaces).values({ name: 'فضای دیگر', ownerId: other.userId }).returning();
    const endpoint = 'https://fcm.googleapis.com/fcm/send/shared-device';
    const otherDevice = 'https://fcm.googleapis.com/fcm/send/other-device';
    const row = (workspaceId: string, userId: string, address = endpoint) => ({
      endpoint: address, workspaceId, userId, p256dh: 'key', auth: 'secret', kinds: ['silent'],
    });
    await db.insert(pushSubscriptions).values([
      row(owner.workspace, owner.userId),
      row(second!.id, owner.userId),
      row(owner.workspace, owner.userId, otherDevice),
      // A former member can still revoke the old row; another user's row is untouched.
      row(other.workspace, owner.userId),
      row(otherSecond!.id, other.userId),
    ]);

    assert.equal((await client()('DELETE', 'push', { endpoint })).status, 401);
    assert.equal((await owner.c('DELETE', 'push', { endpoint }, {})).status, 403);
    assert.equal((await owner.c('DELETE', 'push', { endpoint })).status, 200);

    const remaining = await db.select().from(pushSubscriptions);
    assert.deepEqual(remaining.filter((r) => r.endpoint === endpoint).map((r) => [r.workspaceId, r.userId]),
      [[otherSecond!.id, other.userId]]);
    assert.ok(remaining.some((r) => r.endpoint === otherDevice && r.userId === owner.userId));
  });
});

describe('dashboard preferences', () => {
  it('lets only the owner choose each person and store, and combines visible stores', async () => {
    const owner = await signup('dash-owner@example.com');
    const member = await signup('dash-member@example.com');
    const stranger = await signup('dash-stranger@example.com');
    const path = `workspaces/${owner.workspace}`;
    const [a, b] = await db.insert(stores).values([
      { workspaceId: owner.workspace, name: 'A', url: 'https://dash-a.test' },
      { workspaceId: owner.workspace, name: 'B', url: 'https://dash-b.test' },
    ]).returning();
    const { token } = (await owner.c('POST', `${path}/invites`, {
      label: 'همکار', sections: ['overview'], allStores: true, storeIds: [],
    })).body;
    assert.equal((await member.c('POST', 'invites/accept', { token })).status, 200);

    const settingsPath = `${path}/stores/${a!.id}/settings`;
    const initialSettings = await owner.c('GET', settingsPath);
    assert.equal(initialSettings.status, 200);
    assert.deepEqual(initialSettings.body.dashboardPeople.map((p: any) => p.userId).sort(), [owner.userId, member.userId].sort());
    assert.ok(initialSettings.body.dashboardPeople.every((p: any) => p.widgets.length === DASHBOARD_WIDGETS.length));
    const initial = await member.c('GET', `${path}/dashboard/preferences`);
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body.preferences[a!.id], DASHBOARD_WIDGETS);
    assert.deepEqual(initial.body.combined, DASHBOARD_WIDGETS);

    // Members can read their own layout, but cannot manage the owner's matrix.
    assert.equal((await member.c('GET', settingsPath)).status, 403);
    assert.equal((await member.c('PUT', `${path}/stores/${a!.id}/dashboard/${member.userId}`, { widgets: ['orders'] })).status, 403);
    assert.equal((await owner.c('PUT', `${path}/stores/${a!.id}/dashboard/${member.userId}`, { widgets: ['orders', 'warnings'] })).status, 200);
    // A store with no row yet keeps the default; it does not erase A's choice.
    assert.deepEqual((await member.c('GET', `${path}/dashboard/preferences`)).body.combined, ['orders', 'warnings']);
    assert.equal((await owner.c('PUT', `${path}/stores/${b!.id}/dashboard/${member.userId}`, { widgets: ['orders', 'goals'] })).status, 200);
    assert.equal((await owner.c('PUT', `${path}/stores/${a!.id}/dashboard/${owner.userId}`, { widgets: ['netSales', 'chart'] })).status, 200);
    const ownerView = await owner.c('GET', `${path}/dashboard/preferences`);
    assert.deepEqual(ownerView.body.preferences[a!.id], ['netSales', 'chart']);
    assert.deepEqual(ownerView.body.preferences[b!.id], DASHBOARD_WIDGETS);
    assert.equal((await owner.c('PUT', `${path}/stores/${a!.id}/dashboard/${stranger.userId}`, { widgets: ['orders'] })).status, 404);
    assert.equal((await owner.c('PUT', `${path}/stores/${a!.id}/dashboard/${member.userId}`, { widgets: ['unknown'] })).status, 400);

    const own = await member.c('GET', `${path}/dashboard/preferences`);
    assert.deepEqual(own.body.preferences[a!.id], ['orders', 'warnings']);
    assert.deepEqual(own.body.preferences[b!.id], ['orders', 'goals']);
    assert.deepEqual(own.body.combined, ['orders']);
    const saved = await owner.c('GET', settingsPath);
    assert.deepEqual(saved.body.dashboardPeople.find((p: any) => p.userId === member.userId).widgets, ['orders', 'warnings']);
    assert.equal((await stranger.c('GET', `${path}/dashboard/preferences`)).status, 404);

    // An empty selection is allowed; removing a member also removes their saved layouts.
    assert.equal((await owner.c('PUT', `${path}/stores/${a!.id}/dashboard/${member.userId}`, { widgets: [] })).status, 200);
    assert.deepEqual((await member.c('GET', `${path}/dashboard/preferences`)).body.preferences[a!.id], []);
    await owner.c('DELETE', `${path}/members/${member.userId}`);
    const remaining = await db.select().from(dashboardPreferences).where(eq(dashboardPreferences.workspaceId, owner.workspace));
    assert.equal(remaining.filter((row) => row.userId === member.userId).length, 0);
  });
});

describe('mobile code over SMS.ir', () => {
  const sent: { key: string | undefined; mobile: string; templateId: number; parameters: { name: string; value: string }[] }[] = [];
  let refuse = false;
  let provider: Server;
  let real: Awaited<ReturnType<typeof createApp>>;
  let url: string;

  before(async () => {
    provider = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        sent.push({ key: req.headers['x-api-key'] as string, ...JSON.parse(raw) });
        res.setHeader('content-type', 'application/json').end(JSON.stringify({ status: refuse ? 113 : 1, message: '' }));
      });
    });
    await new Promise<void>((r) => provider.listen(0, '127.0.0.1', r));
    const { port } = provider.address() as AddressInfo;
    const config = loadConfig({ OPEN_SIGNUP: 'false', SMSIR_API_KEY: 'key', SMSIR_TEMPLATE_ID: '123456', SMSIR_URL: `http://127.0.0.1:${port}` });
    real = await createApp(config, db, { rateLimit: false, log: false });
    await real.listen(0, '127.0.0.1');
    url = await real.getUrl();
  });

  after(async () => {
    await real?.close();
    provider?.close();
  });

  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${url}/api/${path}`, { method: 'POST', headers: { 'x-ravand': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  };

  it('texts the code to an account, and nothing to a stranger, answering both alike', async () => {
    const stranger = await post('auth/otp/request', { mobile: '09130000001' });
    assert.deepEqual(stranger, { status: 200, body: {} });
    assert.equal(sent.length, 0);
    assert.equal((await post('auth/otp/request', { mobile: '09130000001' })).status, 429);

    await db.insert(users).values({ name: 'همکار', mobile: '09130000002' });
    assert.deepEqual(await post('auth/otp/request', { mobile: '09130000002' }), { status: 200, body: {} });
    const [message] = sent;
    assert.deepEqual([message!.key, message!.mobile, message!.templateId, message!.parameters[0]!.name], ['key', '09130000002', 123456, 'CODE']);
    assert.equal((await post('auth/otp/verify', { mobile: '09130000002', code: message!.parameters[0]!.value })).status, 200);
  });

  it('reports a refused send and lets it be tried again at once', async () => {
    await db.insert(users).values({ name: 'همکار', mobile: '09130000003' });
    refuse = true;
    assert.equal((await post('auth/otp/request', { mobile: '09130000003' })).status, 502);
    refuse = false;
    assert.equal((await post('auth/otp/request', { mobile: '09130000003' })).status, 200);
  });

  it('lets an invited person sign up with a mobile and join', async () => {
    const owner = await signup('sms-owner@example.com');
    const { body } = await owner.c('POST', `workspaces/${owner.workspace}/invites`, { label: 'همکار', sections: ['overview'], allStores: true, storeIds: [], hideAmounts: false });
    assert.ok(body.token, JSON.stringify(body));
    const mobile = '09130000004';
    await post('auth/otp/request', { mobile, invite: body.token });
    const code = sent.at(-1)!.parameters[0]!.value;
    assert.equal(sent.at(-1)!.mobile, mobile);
    const joined = await post('auth/otp/verify', { mobile, code, invite: body.token, name: 'تازه‌وارد' });
    assert.deepEqual(joined, { status: 200, body: { ok: true, workspaceId: owner.workspace } });
  });
});
