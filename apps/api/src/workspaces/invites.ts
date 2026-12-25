import { ConflictException, NotFoundException } from '@nestjs/common';
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import { sha256 } from '../auth/crypto.js';
import type { Db } from '../db/db.js';
import { invites, members, memberStores, stores, workspacePeople, workspaces } from '../db/schema.js';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export const usable = (raw: string) =>
  and(eq(invites.tokenHash, sha256(raw)), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date()));

/** Makes the user a member as the link describes; returns the workspace id. */
export async function acceptInvite(tx: Tx, token: string, userId: string): Promise<string> {
  // Marking it accepted first makes the link single-use even under concurrent requests.
  const [invite] = await tx.update(invites).set({ acceptedAt: new Date() }).where(usable(token)).returning();
  if (!invite) throw new NotFoundException('لینک دعوت معتبر نیست یا منقضی شده است');
  const wid = invite.workspaceId;
  const [workspace] = await tx.select().from(workspaces).where(eq(workspaces.id, wid));
  // Throwing rolls back, so the link stays usable for the intended person.
  if (workspace!.ownerId === userId) throw new ConflictException('شما مالک این فضای کاری هستید');
  if (invite.personId) {
    const [person] = await tx.select().from(workspacePeople).where(and(
      eq(workspacePeople.id, invite.personId), eq(workspacePeople.workspaceId, wid),
    ));
    if (!person) throw new NotFoundException('شخص معرفی‌شده پیدا نشد');
    if (person.userId && person.userId !== userId) {
      throw new ConflictException('این شخص قبلاً به workspace دیگری متصل شده است');
    }
    if (!person.userId) {
      const [linked] = await tx.update(workspacePeople).set({ userId }).where(and(
        eq(workspacePeople.id, person.id), isNull(workspacePeople.userId),
      )).returning();
      if (!linked) throw new ConflictException('این شخص قبلاً به حساب دیگری متصل شده است');
    }
  }
  const added = await tx.insert(members).values({
    workspaceId: wid, userId, sections: invite.sections, allStores: invite.allStores, hideAmounts: invite.hideAmounts,
  }).onConflictDoNothing().returning();
  if (!added.length) throw new ConflictException('شما قبلاً عضو این فضای کاری هستید');
  if (invite.storeIds.length) {
    const existing = await tx.select({ id: stores.id }).from(stores)
      .where(and(eq(stores.workspaceId, wid), inArray(stores.id, invite.storeIds)));
    if (existing.length) {
      await tx.insert(memberStores).values(existing.map((s) => ({ workspaceId: wid, userId, storeId: s.id })));
    }
  }
  return wid;
}
