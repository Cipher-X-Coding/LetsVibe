import { fileURLToPath } from 'node:url';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema> & { $client: pg.Pool };
export const DB = Symbol('db');
export const CONFIG = Symbol('config');

export async function openDb(url: string): Promise<Db> {
  const db = drizzle(new pg.Pool({ connectionString: url }), { schema });
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../../drizzle', import.meta.url)) });
  return db;
}
