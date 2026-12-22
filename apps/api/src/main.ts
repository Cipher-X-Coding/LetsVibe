import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db/db.js';

const config = loadConfig();
const db = await openDb(config.databaseUrl);
const app = await createApp(config, db);
await app.listen(config.port, '0.0.0.0');
