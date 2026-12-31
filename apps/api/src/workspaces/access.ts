import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { SECTIONS } from './sections.js';
import { members, memberStores, stores, workspaces } from '../db/schema.js';

@Injectable()
export class AccessService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async requireOwner(workspaceId: string, userId: string): Promise<void> {
    const access = await this.access(workspaceId, userId);
    if (!access.owner) throw new ForbiddenException('فقط مالک به این بخش دسترسی دارد');
  }

  /** What the user may see in reports. */
  async rights(workspaceId: string, userId: string) {
    const access = await this.access(workspaceId, userId);
    return {
      owner: access.owner,
      sections: (access.owner ? SECTIONS : access.sections) as readonly string[],
      hideAmounts: access.hideAmounts,
    };
  }

  /** The single source of truth for which stores a user may see. Reports must go through this. */
  async visibleStores(workspaceId: string, userId: string) {
    const access = await this.access(workspaceId, userId);
    const columns = {
      id: stores.id, name: stores.name, url: stores.url, currency: stores.currency, timezone: stores.timezone,
      connected: sql<boolean>`${stores.secret} is not null`, piiEnabled: stores.piiEnabled,
      pending: stores.pending, importTotal: stores.importTotal, importDone: stores.importDone,
      lastSyncAt: stores.lastSyncAt, stockAt: stores.stockAt,
      orderCount: sql<number>`(select count(*)::int from orders o where o.store_id = "stores"."id" and not o.deleted)`,
    };
    if (access.allStores) {
      return this.db.select(columns).from(stores)
        .where(eq(stores.workspaceId, workspaceId)).orderBy(stores.createdAt);
    }
    return this.db.select(columns).from(memberStores)
      .innerJoin(stores, eq(stores.id, memberStores.storeId))
      .where(and(eq(memberStores.workspaceId, workspaceId), eq(memberStores.userId, userId)))
      .orderBy(stores.createdAt);
  }

  private async access(workspaceId: string, userId: string) {
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
    if (workspace?.ownerId === userId) return { owner: true, allStores: true, sections: [] as string[], hideAmounts: false };
    const [member] = await this.db.select().from(members)
      .where(and(eq(members.workspaceId, workspaceId), eq(members.userId, userId)));
    // 404 rather than 403, so outsiders cannot probe which workspaces exist.
    if (!member) throw new NotFoundException('پیدا نشد');
    return { owner: false, allStores: member.allStores, sections: member.sections, hideAmounts: member.hideAmounts };
  }
}
