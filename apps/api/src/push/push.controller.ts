import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { pushSubscriptions } from '../db/schema.js';
import { parse, uuid } from '../validation.js';
import { PUSH_KINDS, type PushKind } from './kinds.js';
import { PushService } from './push.service.js';

/** The server posts to this address, so only the browsers' own push services are accepted. */
const endpoint = z.url({ protocol: /^https$/ }).max(1000).refine(
  (u) => /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(new URL(u).hostname),
  'سرویس اعلان این مرورگر شناخته نشد',
);
const device = z.object({ endpoint });
const subscribe = z.object({
  endpoint,
  p256dh: z.string().min(20).max(200),
  auth: z.string().min(8).max(100),
  kinds: z.array(z.enum(Object.keys(PUSH_KINDS) as [PushKind, ...PushKind[]])).min(1, 'دست‌کم یک اعلان را انتخاب کنید').max(20),
});

@UseGuards(AuthGuard)
@Controller('api/workspaces/:wid/push')
export class PushController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(PushService) private readonly push: PushService) {}

  /** The key to subscribe with, what may be asked for, and what this device has asked for. */
  @Post('state') @HttpCode(200)
  async state(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const workspaceId = parse(uuid, wid);
    const allowed = await this.push.allowed(workspaceId, user.id);
    const input = parse(z.object({ endpoint: z.string().max(1000).optional() }), body);
    const own = input.endpoint ? await this.own(workspaceId, user.id, input.endpoint) : undefined;
    return { publicKey: (await this.push.keys()).publicKey, allowed, kinds: own?.kinds ?? null };
  }

  @Put()
  async save(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const workspaceId = parse(uuid, wid);
    const allowed = await this.push.allowed(workspaceId, user.id);
    const input = parse(subscribe, body);
    const row = { ...input, workspaceId, userId: user.id, kinds: input.kinds.filter((k) => allowed.includes(k)) };
    await this.db.insert(pushSubscriptions).values(row)
      .onConflictDoUpdate({ target: [pushSubscriptions.endpoint, pushSubscriptions.workspaceId], set: row });
    return { ok: true };
  }

  @Post('remove') @HttpCode(200)
  async remove(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const input = parse(device, body);
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.workspaceId, parse(uuid, wid)),
      eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, input.endpoint)));
    return { ok: true };
  }

  /** Sends one now and says honestly whether it left: the push service may be out of this server's reach. */
  @Post('test') @HttpCode(200)
  async test(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const own = await this.own(parse(uuid, wid), user.id, parse(device, body).endpoint);
    if (!own) throw new NotFoundException('اعلان این دستگاه روشن نیست');
    try {
      await this.push.deliver(own, { title: 'اعلان آزمایشی روند', body: 'اعلان‌ها روی این دستگاه کار می‌کنند.', url: '/notifications', tag: 'test' });
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      throw new BadRequestException(status
        ? `سرویس اعلان مرورگر پیام را نپذیرفت (خطای ${status})`
        : 'سرور شما به سرویس اعلان این مرورگر دسترسی ندارد (احتمالاً از ایران بسته است)');
    }
    return { ok: true };
  }

  private async own(workspaceId: string, userId: string, address: string) {
    const [found] = await this.db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.workspaceId, workspaceId),
      eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, address)));
    return found;
  }
}

/** Remove this browser from every workspace without requiring a workspace membership. */
@UseGuards(AuthGuard)
@Controller('api/push')
export class PushDeviceController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Delete() @HttpCode(200)
  async remove(@CurrentUser() user: User, @Body() body: unknown) {
    const input = parse(device, body);
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, user.id),
      eq(pushSubscriptions.endpoint, input.endpoint)));
    return { ok: true };
  }
}
