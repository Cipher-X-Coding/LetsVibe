/** Server administration from the shell; used by deploy/admin.sh. */
import { eq } from 'drizzle-orm';
import { AuthService } from './auth/auth.service.js';
import { loadConfig } from './config.js';
import { openDb } from './db/db.js';
import { users } from './db/schema.js';

const [command, email] = process.argv.slice(2);
const db = await openDb(loadConfig().databaseUrl);
try {
  if (command === 'users') {
    for (const u of await db.select().from(users).orderBy(users.createdAt, users.id)) {
      console.log(`${u.createdAt.toISOString().slice(0, 10)}  ${u.email ?? u.mobile}  ${u.name}`);
    }
  } else if (command === 'reset' && email) {
    const [user] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
    if (!user) throw new Error(`no account with the email ${email}`);
    const token = await new AuthService(db).resetToken(user.id);
    console.log(`https://${process.env.SERVER_IP ?? 'SERVER_IP'}/reset#${token}`);
  } else {
    throw new Error('usage: users | reset <email>');
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
