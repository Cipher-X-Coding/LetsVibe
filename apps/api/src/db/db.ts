import { fileURLToPath } from 'node:url';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema> & { $client: pg.Pool };
export const DB = Symbol('db');
export const CONFIG = Symbol('config');

export async function openDb(url: string): Promise<Db> {
  const pool = new pg.Pool({ connectionString: url });
  // A lost connection (a database restart) must not crash the process; the pool opens a new one on the next query.
  pool.on('error', (error) => console.error('database connection lost:', error.message));
  pool.on('connect', (client) => client.on('error', () => {}));
  const db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../../drizzle', import.meta.url)) });
  return db;
}
