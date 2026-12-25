import {
  Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, StreamableFile, UseGuards,
} from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { stores, workspaces } from '../db/schema.js';
import { toXlsx } from '../reports/files.js';
import { jalaliDate } from '../reports/export.service.js';
import { localDate } from '../reports/timezone.js';
import { parse, uuid } from '../validation.js';
import { AccessService } from '../workspaces/access.js';
import { FollowupService, SOURCES } from './followups.service.js';

const days = z.coerce.number().pipe(z.union([z.literal(7), z.literal(30), z.literal(90)])).default(30);
const person = z.string().min(1).max(40);

/** Names and phones, so it takes the same permission as finding people in the search. */
@UseGuards(AuthGuard)
@Controller('api/workspaces/:wid/stores/:sid/followups')
export class FollowupController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(FollowupService) private readonly followups: FollowupService,
  ) {}

  @Get()
  async list(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user);
    return this.followups.list(list, parse(z.object({ days }), query).days, !viewer.hideAmounts, new Date(), list.length > 1 ? unit : undefined);
  }

  @Get('delayed')
  async delayed(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user);
    const after = z.coerce.number().pipe(z.union([z.literal(2), z.literal(3), z.literal(5), z.literal(7)])).optional();
    return this.followups.delayed(list, parse(z.object({ days: after }), query).days ?? list[0]?.alerts?.delayedDays ?? 3, !viewer.hideAmounts, new Date(), list.length > 1 ? unit ?? undefined : undefined);
  }

  @Get('results')
  async results(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user);
    return this.followups.results(list, parse(z.object({ days }), query).days, !viewer.hideAmounts, new Date(), list.length > 1 ? unit ?? undefined : undefined);
  }

  @Get('carts')
  async carts(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User) {
    const { list, unit, viewer } = await this.scope(wid, sid, user);
    return this.followups.carts(list, !viewer.hideAmounts, new Date(), list.length > 1 ? unit ?? undefined : undefined);
  }

  /** A file of contacts, so for the owner alone, like the customer lists. */
  @Get('export')
  async export(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user);
    if (!viewer.owner) throw new ForbiddenException('فایل شماره‌ها فقط برای مالک است');
    const data = await this.followups.list(list, parse(z.object({ days }), query).days, true, new Date(), list.length > 1 ? unit : undefined);
    const timezones = new Map(list.map((store) => [store.id, store.timezone]));
    const date = (iso: string, store: string) => jalaliDate(localDate(timezones.get(store) ?? list[0]!.timezone, new Date(iso)));
    const body = await toXlsx([{ name: 'در انتظار پیگیری', rows: [
      ['نام', 'موبایل', 'آخرین تلاش', 'دفعات', 'مبلغ', 'ارز', 'درگاه', 'محصولات', 'فروشگاه'],
      ...data.waiting.map((f) => [
        f.name, f.mobile, date(f.last, f.store), f.attempts, f.money!.amount, f.money!.currency === 'IRT' ? 'تومان' : f.money!.currency === 'IRR' ? 'ریال' : f.money!.currency,
        f.gateway, f.items.map((i) => `${i.name} × ${i.quantity}`).join('، '), f.storeName,
      ]),
    ] }]);
    return new StreamableFile(body, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="ravand-followups.xlsx"',
    });
  }

  @Post() @HttpCode(200)
  async mark(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const input = parse(z.object({ person, note: z.string().trim().max(300, 'یادداشت حداکثر ۳۰۰ حرف است').default(''), source: z.enum(SOURCES).default('order') }), body);
    await this.followups.mark(await this.one(wid, sid, user), input.person, user.id, input.note, new Date(), input.source);
    return { ok: true };
  }

  @Delete(':person')
  async unmark(@Param('wid') wid: string, @Param('sid') sid: string, @Param('person') who: string, @CurrentUser() user: User) {
    await this.followups.unmark(await this.one(wid, sid, user), parse(person, who));
    return { ok: true };
  }

  private async one(wid: string, sid: string, user: User) {
    const { list } = await this.scope(wid, parse(uuid, sid), user);
    return list[0]!.id;
  }

  private async scope(wid: string, sid: string, user: User) {
    const workspaceId = parse(uuid, wid);
    const viewer = await this.access.rights(workspaceId, user.id);
    if (!viewer.sections.includes('lookup')) throw new ForbiddenException('به این بخش دسترسی ندارید');
    const ids = (await this.access.visibleStores(workspaceId, user.id)).map((s) => s.id).filter((id) => sid === 'all' || id === sid);
    if (!ids.length) throw new NotFoundException('پیدا نشد');
    const list = await this.db.select().from(stores).where(inArray(stores.id, ids)).orderBy(stores.createdAt);
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
    return { list, unit: workspace!.displayUnit, viewer };
  }
}
