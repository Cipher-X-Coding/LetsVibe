// Local PostgreSQL for development, so neither Docker nor a system install is needed.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { default: EmbeddedPostgres } = await import(require.resolve('embedded-postgres'));

const databaseDir = fileURLToPath(new URL('../.cache/postgres', import.meta.url));
const pg = new EmbeddedPostgres({
  databaseDir, port: 5433, user: 'ravand', password: 'ravand', persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C.UTF-8'],
});
const fresh = !existsSync(`${databaseDir}/PG_VERSION`);
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase('ravand');
console.log('PostgreSQL ready on 127.0.0.1:5433');
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => { await pg.stop(); process.exit(0); });
}
setInterval(() => {}, 1 << 30);
