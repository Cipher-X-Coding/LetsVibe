import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db/db.js';
import { PushService } from './push/push.service.js';

const config = loadConfig();
const db = await openDb(config.databaseUrl);
const app = await createApp(config, db);
await app.listen(config.port, '0.0.0.0');

// News for the phones that asked; see push.service.ts.
const push = app.get(PushService);
setInterval(() => void push.any().then((some) => (some ? push.tick() : undefined))
  .catch((error: Error) => console.error(`Notifications: ${error.message}`)), 10 * 60_000).unref();
