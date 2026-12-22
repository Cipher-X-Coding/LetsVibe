import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import EmbeddedPostgres from 'embedded-postgres';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb, type Db } from '../src/db/db.js';
import { invites, otpCodes, stores, users } from '../src/db/schema.js';

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer().listen(0, () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => resolve(port));
  });
});

let pg: EmbeddedPostgres;
let dir: string;
let db: Db;
let app: Awaited<ReturnType<typeof createApp>>;
let limited: Awaited<ReturnType<typeof createApp>>;
let base: string;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ravand-test-'));
  const port = await freePort();
  pg = new EmbeddedPostgres({
    databaseDir: dir, port, user: 'ravand', password: 'ravand', persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C.UTF-8'], onLog: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('ravand');
  db = await openDb(`postgres://ravand:ravand@127.0.0.1:${port}/ravand`);
  app = await createApp(loadConfig({ OTP_DEV_ECHO: 'true' }), db, { rateLimit: false, log: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});

after(async () => {
  await app?.close();
  await limited?.close();
  await db?.$client.end();
  await pg?.stop();
  if (dir) await rm(dir, { recursive: true, force: true });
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
