import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { testDb } from './helpers.js';

let server: Awaited<ReturnType<typeof testDb>>;
let app: Awaited<ReturnType<typeof createApp>>;
let base: string;
let backups: string;

before(async () => {
  server = await testDb();
  backups = await mkdtemp(join(tmpdir(), 'ravand-backups-'));
  app = await createApp(loadConfig({ OPEN_SIGNUP: 'false', BACKUP_DIR: backups }), server.db, { rateLimit: false, log: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
after(async () => {
  await app?.close();
  await server?.stop();
  await rm(backups, { recursive: true, force: true });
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
    const json = res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined;
    return { status: res.status, body: json, text };
  };
}
const account = (email: string) => ({ name: 'نام', email, password: 'password123' });

describe('a closed server', () => {
  const owner = client();
  const member = client();

  it('takes the first account, then only invited ones', async () => {
    assert.deepEqual((await client()('GET', 'config')).body, { signup: true, first: true, sms: false });
    assert.equal((await owner('POST', 'auth/register', account('owner@example.com'))).status, 201);
    assert.deepEqual((await client()('GET', 'config')).body, { signup: false, first: false, sms: false });
    assert.equal((await client()('POST', 'auth/register', account('stranger@example.com'))).status, 403);
    assert.equal((await client()('POST', 'auth/register', { ...account('x@example.com'), invite: 'a'.repeat(40) })).status, 404);

    const wid = (await owner('GET', 'auth/me')).body.workspaces[0].id;
    const { token } = (await owner('POST', `workspaces/${wid}/invites`, { label: 'همکار', sections: ['overview'], allStores: true })).body;
    const joined = await member('POST', 'auth/register', { ...account('member@example.com'), invite: token });
    assert.equal(joined.body.workspaceId, wid);
    assert.ok((await member('GET', 'auth/me')).body.workspaces.some((w: any) => w.id === wid));
    // The link made one account and cannot make another.
    assert.equal((await client()('POST', 'auth/register', { ...account('second@example.com'), invite: token })).status, 404);
    assert.equal((await client()('POST', 'auth/login', { email: 'second@example.com', password: 'password123' })).status, 401);
  });

  it('lets only the administrator reset a password, once, and signs the account out', async () => {
    const me = async (c: typeof owner) => (await c('GET', 'auth/me')).body;
    const [admin, other] = [await me(owner), await me(member)];
    assert.deepEqual([admin.isAdmin, other.isAdmin], [true, false]);
    assert.equal((await member('POST', `users/${admin.user.id}/reset-link`)).status, 403);
    const { token } = (await owner('POST', `users/${other.user.id}/reset-link`)).body;
    assert.equal((await client()('POST', 'auth/reset', { token, password: 'short' })).status, 400);
    assert.equal((await client()('POST', 'auth/reset', { token, password: 'new-password-1' })).status, 200);
    assert.equal((await member('GET', 'auth/me')).status, 401);
    assert.equal((await client()('POST', 'auth/reset', { token, password: 'new-password-2' })).status, 404);
    assert.equal((await member('POST', 'auth/login', { email: 'member@example.com', password: 'password123' })).status, 401);
    assert.equal((await member('POST', 'auth/login', { email: 'member@example.com', password: 'new-password-1' })).status, 200);
  });

  it('gives backups to the administrator only, and nothing but backup files', async () => {
    const name = 'ravand-2026-12-22-030000.dump';
    await writeFile(join(backups, name), 'dump-content');
    await writeFile(join(backups, 'secret.txt'), 'no');
    assert.equal((await member('GET', 'backups')).status, 403);
    assert.equal((await member('GET', `backups/${name}`)).status, 403);
    assert.equal((await client()('GET', `backups/${name}`)).status, 401);
    assert.deepEqual((await owner('GET', 'backups')).body.files.map((f: any) => f.name), [name]);
    assert.equal((await owner('GET', `backups/${name}`)).text, 'dump-content');
    for (const bad of ['secret.txt', '..%2Fsecret.txt', 'ravand-2026-12-22-030001.dump']) {
      assert.equal((await owner('GET', `backups/${bad}`)).status, 404, bad);
    }
  });
});
