import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { openDb } from '../src/db/db.js';

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer().listen(0, () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => resolve(port));
  });
});

/** A throwaway PostgreSQL with the migrations applied. */
export async function testDb() {
  const dir = await mkdtemp(join(tmpdir(), 'ravand-test-'));
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir: dir, port, user: 'ravand', password: 'ravand', persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C.UTF-8'], onLog: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('ravand');
  const db = await openDb(`postgres://ravand:ravand@127.0.0.1:${port}/ravand`);
  return {
    db,
    async stop() {
      await db.$client.end();
      await pg.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
