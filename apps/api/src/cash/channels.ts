import { and, eq, inArray, ne } from 'drizzle-orm';
import type { Db } from '../db/db.js';
import { cheques, expenses, stores } from '../db/schema.js';
import { matching } from '../reports/breakdown.service.js';

type Groups = { name: string; gateways: string[] }[];

/** What was filed under a gateway group follows it when the group is given a new name. */
export async function renameChannels(db: Db, store: { id: string; workspaceId: string; paymentGroups: Groups }, next: Groups) {
  const names = (groups: Groups) => new Set(groups.map((g) => matching(g.name)));
  const [before, after] = [names(store.paymentGroups), names(next)];
  const others = names((await db.select().from(stores).where(and(eq(stores.workspaceId, store.workspaceId), ne(stores.id, store.id))))
    .flatMap((s) => s.paymentGroups));
  for (const old of store.paymentGroups) {
    const key = matching(old.name);
    if (after.has(key) || others.has(key)) continue;
    const renamed = next.find((g) => !before.has(matching(g.name)) && g.gateways.some((x) => old.gateways.includes(x)));
    if (!renamed) continue;
    for (const table of [expenses, cheques]) {
      await db.update(table).set({ channel: renamed.name })
        .where(and(eq(table.workspaceId, store.workspaceId), inArray(table.channel, [old.name, key])));
    }
  }
}
