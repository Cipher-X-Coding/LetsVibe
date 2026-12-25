import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject,
  NotFoundException, Param, Patch, Post, UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { newToken, sha256 } from '../auth/crypto.js';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { dashboardPreferences, invites, members, memberStores, stores, users, workspacePeople, workspaces } from '../db/schema.js';
import * as v from '../validation.js';
import { AccessService } from './access.js';
import { acceptInvite, usable } from './invites.js';
import { SECTIONS } from './sections.js';
import { categoryShareTotalIs100 } from '../reports/category-shares.js';

const INVITE_TTL_MS = 7 * 24 * 3_600_000;

const grant = z.object({
  sections: z.array(z.enum(SECTIONS)).min(1, 'حداقل یک بخش را انتخاب کنید')
    .transform((s) => [...new Set(s)]),
  allStores: z.boolean(),
  hideAmounts: z.boolean().default(false),
  storeIds: z.array(v.uuid).max(500).default([]).transform((s) => [...new Set(s)]),
});
const token = z.object({ token: z.string().min(20).max(100) });

@Controller('api')
export class WorkspacesController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(AccessService) private readonly access: AccessService) {}

  @UseGuards(AuthGuard) @Get('workspaces/:wid/members')
  async members(@Param('wid') wid: string, @CurrentUser() user: User) {
    await this.owner(wid, user);
    const rows = await this.db.select({ member: members, user: users }).from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.workspaceId, wid)).orderBy(members.createdAt);
    const granted = await this.db.select().from(memberStores).where(eq(memberStores.workspaceId, wid));
    return rows.map(({ member, user: u }) => ({
      userId: u.id, name: u.name, contact: u.email ?? u.mobile,
      sections: member.sections, allStores: member.allStores, hideAmounts: member.hideAmounts,
      storeIds: granted.filter((g) => g.userId === u.id).map((g) => g.storeId),
    }));
  }

  @UseGuards(AuthGuard) @Patch('workspaces/:wid/members/:uid')
  async updateMember(
    @Param('wid') wid: string, @Param('uid') uid: string, @CurrentUser() user: User, @Body() body: unknown,
  ) {
    await this.owner(wid, user);
    v.parse(v.uuid, uid);
    const input = v.parse(grant, body);
    await this.requireStores(wid, input.storeIds);
    await this.db.transaction(async (tx) => {
      const found = await tx.update(members)
        .set({ sections: input.sections, allStores: input.allStores, hideAmounts: input.hideAmounts })
        .where(and(eq(members.workspaceId, wid), eq(members.userId, uid))).returning();
      if (!found.length) throw new NotFoundException('پیدا نشد');
      await tx.delete(memberStores).where(and(eq(memberStores.workspaceId, wid), eq(memberStores.userId, uid)));
      if (!input.allStores && input.storeIds.length) {
        await tx.insert(memberStores)
          .values(input.storeIds.map((storeId) => ({ workspaceId: wid, userId: uid, storeId })));
      }
    });
    return { ok: true };
  }

  @UseGuards(AuthGuard) @Delete('workspaces/:wid/members/:uid')
  async removeMember(@Param('wid') wid: string, @Param('uid') uid: string, @CurrentUser() user: User) {
    await this.owner(wid, user);
    const userId = v.parse(v.uuid, uid);
    await this.db.transaction(async (tx) => {
      const removed = await tx.delete(members).where(and(eq(members.workspaceId, wid), eq(members.userId, userId)))
        .returning({ userId: members.userId });
      if (!removed.length) return;
      await tx.delete(dashboardPreferences).where(and(
        eq(dashboardPreferences.workspaceId, wid), eq(dashboardPreferences.userId, userId),
      ));
      const named = await tx.select({ id: workspacePeople.id }).from(workspacePeople).where(and(
        eq(workspacePeople.workspaceId, wid), eq(workspacePeople.userId, userId),
      ));
      const personIds = new Set(named.map((person) => person.id));
      // Keep an explicitly named person available for a future invitation or a
      // manual allocation, but do not leave their old user-based grant behind.
      await tx.update(workspacePeople).set({ userId: null }).where(and(
        eq(workspacePeople.workspaceId, wid), eq(workspacePeople.userId, userId),
      ));
      // Shares live with the store's gateway groups. Remove the departed
      // person through either identity; if the remaining split no longer totals
      // 100, disable that group's split until the owner configures it again.
      const storeRows = await tx.select({ id: stores.id, paymentGroups: stores.paymentGroups })
        .from(stores).where(eq(stores.workspaceId, wid));
      for (const store of storeRows) {
        let changed = false;
        const paymentGroups = store.paymentGroups.map((group) => {
          const belongsToDeparture = (share: { userId?: string; personId?: string }) =>
            share.userId === userId || (!!share.personId && personIds.has(share.personId));
          if (!group.shares?.some(belongsToDeparture)) return group;
          changed = true;
          const remaining = group.shares.filter((share) => !belongsToDeparture(share));
          const valid = !remaining.length || categoryShareTotalIs100(remaining);
          return { ...group, shares: valid ? remaining : [] };
        });
        if (changed) await tx.update(stores).set({ paymentGroups }).where(eq(stores.id, store.id));
      }
    });
    return { ok: true };
  }

  /** Named people are independent of accounts, so they can be allocated before they join. */
  @UseGuards(AuthGuard) @Get('workspaces/:wid/people')
  async people(@Param('wid') wid: string, @CurrentUser() user: User) {
    await this.owner(wid, user);
    const rows = await this.db.select().from(workspacePeople)
      .where(eq(workspacePeople.workspaceId, wid)).orderBy(workspacePeople.createdAt);
    return rows.map((person) => ({ ...person, personId: person.id }));
  }

  @UseGuards(AuthGuard) @Post('workspaces/:wid/people')
  async createPerson(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    await this.owner(wid, user);
    const input = v.parse(z.object({ name: v.name }), body);
    const [person] = await this.db.insert(workspacePeople).values({ workspaceId: wid, name: input.name }).returning();
    return { ...person, personId: person!.id };
  }

  @UseGuards(AuthGuard) @Patch('workspaces/:wid/people/:pid')
  async renamePerson(@Param('wid') wid: string, @Param('pid') pid: string, @CurrentUser() user: User, @Body() body: unknown) {
    await this.owner(wid, user);
    const input = v.parse(z.object({ name: v.name }), body);
    const [person] = await this.db.update(workspacePeople).set({ name: input.name }).where(and(
      eq(workspacePeople.workspaceId, wid), eq(workspacePeople.id, v.parse(v.uuid, pid)),
    )).returning();
    if (!person) throw new NotFoundException('پیدا نشد');
    return { ...person, personId: person.id };
  }

  @UseGuards(AuthGuard) @Delete('workspaces/:wid/people/:pid')
  async removePerson(@Param('wid') wid: string, @Param('pid') pid: string, @CurrentUser() user: User) {
    await this.owner(wid, user);
    const personId = v.parse(v.uuid, pid);
    await this.db.transaction(async (tx) => {
      const [person] = await tx.select().from(workspacePeople).where(and(
        eq(workspacePeople.workspaceId, wid), eq(workspacePeople.id, personId),
      ));
      if (!person) throw new NotFoundException('پیدا نشد');
      if (person.userId) throw new ConflictException('ابتدا دسترسی این عضو را حذف کنید');
      await tx.delete(invites).where(and(eq(invites.workspaceId, wid), eq(invites.personId, personId)));
      const storeRows = await tx.select({ id: stores.id, paymentGroups: stores.paymentGroups })
        .from(stores).where(eq(stores.workspaceId, wid));
      for (const store of storeRows) {
        let changed = false;
        const paymentGroups = store.paymentGroups.map((group) => {
          if (!group.shares?.some((share) => share.personId === personId)) return group;
          changed = true;
          const remaining = group.shares.filter((share) => share.personId !== personId);
          const valid = !remaining.length || categoryShareTotalIs100(remaining);
          return { ...group, shares: valid ? remaining : [] };
        });
        if (changed) await tx.update(stores).set({ paymentGroups }).where(eq(stores.id, store.id));
      }
      await tx.delete(workspacePeople).where(eq(workspacePeople.id, personId));
    });
    return { ok: true };
  }

  @UseGuards(AuthGuard) @Get('workspaces/:wid/invites')
  async invites(@Param('wid') wid: string, @CurrentUser() user: User) {
    await this.owner(wid, user);
    return this.db.select({
      id: invites.id, label: invites.label, expiresAt: invites.expiresAt,
      personId: invites.personId, personName: workspacePeople.name,
    }).from(invites).leftJoin(workspacePeople, eq(workspacePeople.id, invites.personId))
      .where(and(eq(invites.workspaceId, wid), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())))
      .orderBy(invites.createdAt);
  }

  /** The raw token is returned once; only its hash is stored. */
  @UseGuards(AuthGuard) @Post('workspaces/:wid/invites')
  async createInvite(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    await this.owner(wid, user);
    const input = v.parse(grant.extend({ label: v.name, personId: v.uuid.optional() }), body);
    await this.requireStores(wid, input.storeIds);
    const raw = newToken();
    const personId = await this.db.transaction(async (tx) => {
      let personId = input.personId;
      if (personId) {
        const [person] = await tx.select().from(workspacePeople).where(and(
          eq(workspacePeople.workspaceId, wid), eq(workspacePeople.id, personId),
        ));
        if (!person) throw new BadRequestException('شخص معرفی‌شده معتبر نیست');
        if (person.userId) throw new ConflictException('این شخص قبلاً عضو workspace است');
        const active = await tx.select({ id: invites.id }).from(invites).where(and(
          eq(invites.workspaceId, wid), eq(invites.personId, personId),
          isNull(invites.acceptedAt), gt(invites.expiresAt, new Date()),
        ));
        if (active.length) throw new ConflictException('برای این شخص لینک دعوت فعال است؛ اول آن را لغو کنید');
      } else {
        // Each new link introduces its own named person.  Reusing a row just
        // because two labels match could accidentally block a different person
        // from accepting the second link; an existing person is chosen only by
        // an explicit personId.
        const [made] = await tx.insert(workspacePeople).values({ workspaceId: wid, name: input.label }).returning();
        personId = made!.id;
      }
      await tx.insert(invites).values({
        workspaceId: wid, tokenHash: sha256(raw), label: input.label, personId,
        sections: input.sections, allStores: input.allStores, hideAmounts: input.hideAmounts,
        storeIds: input.allStores ? [] : input.storeIds,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      });
      return personId;
    });
    return { token: raw, personId };
  }

  @UseGuards(AuthGuard) @Delete('workspaces/:wid/invites/:id')
  async revokeInvite(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User) {
    await this.owner(wid, user);
    await this.db.delete(invites).where(and(eq(invites.workspaceId, wid), eq(invites.id, v.parse(v.uuid, id))));
    return { ok: true };
  }

  // The token travels in the body so it does not end up in access logs.
  @Throttle({ default: { limit: 20, ttl: 60_000 } }) @Post('invites/preview') @HttpCode(200)
  async preview(@Body() body: unknown) {
    const input = v.parse(token, body);
    const [row] = await this.db.select({ workspace: workspaces.name }).from(invites)
      .innerJoin(workspaces, eq(workspaces.id, invites.workspaceId))
      .where(usable(input.token));
    if (!row) throw new NotFoundException('لینک دعوت معتبر نیست یا منقضی شده است');
    return row;
  }

  @UseGuards(AuthGuard) @Post('invites/accept') @HttpCode(200)
  async accept(@CurrentUser() user: User, @Body() body: unknown) {
    const input = v.parse(token, body);
    return this.db.transaction(async (tx) => ({ workspaceId: await acceptInvite(tx, input.token, user.id) }));
  }

  private async owner(wid: string, user: User): Promise<void> {
    await this.access.requireOwner(v.parse(v.uuid, wid), user.id);
  }

  private async requireStores(wid: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const found = await this.db.select({ id: stores.id }).from(stores)
      .where(and(eq(stores.workspaceId, wid), inArray(stores.id, ids)));
    if (found.length !== ids.length) throw new BadRequestException('فروشگاه انتخاب‌شده معتبر نیست');
  }
}
