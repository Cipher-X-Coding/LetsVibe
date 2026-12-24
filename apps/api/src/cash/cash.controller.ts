import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { cheques, expenses, stores, workspaces } from '../db/schema.js';
import { parse, uuid } from '../validation.js';
import { AccessService } from '../workspaces/access.js';
import { CashService } from './cash.service.js';

const day = z.iso.date('تاریخ معتبر نیست').refine((d) => d >= '2000-01-01' && d <= '2100-01-01', 'تاریخ معتبر نیست');
const entry = z.object({
  title: z.string().trim().min(1, 'برای هزینه نام بنویسید').max(80, 'نام حداکثر ۸۰ حرف است'),
  amount: z.number('مبلغ را بنویسید').positive('مبلغ را بنویسید').max(1e15),
  kind: z.enum(['expense', 'purchase']),
  monthly: z.boolean(),
  date: day,
});

const cheque = z.object({
  direction: z.enum(['in', 'out']),
  amount: z.number('مبلغ را بنویسید').positive('مبلغ را بنویسید').max(1e15),
  party: z.string().trim().min(1, 'طرف حساب را بنویسید').max(80, 'نام حداکثر ۸۰ حرف است'),
  number: z.string().trim().max(30, 'شمارهٔ چک حداکثر ۳۰ نویسه است').default(''),
  issued: day,
  due: day,
  kind: z.enum(['expense', 'purchase']).optional(),
  cost: z.number().min(0).max(1e15).nullable().default(null),
}).refine((c) => c.direction === 'in' || c.kind, 'بابت چک را انتخاب کنید');
const state = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['pending', 'cleared', 'bounced']) }),
  z.object({
    status: z.literal('spent'),
    spentTo: z.string().trim().min(1, 'بنویسید چک را به چه کسی دادید').max(80, 'نام حداکثر ۸۰ حرف است'),
    spentKind: z.enum(['expense', 'purchase']),
  }),
]);

/** The whole business's money, so for those who see profit, amounts and every store. */
@UseGuards(AuthGuard)
@Controller('api/workspaces/:wid/cash')
export class CashController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(CashService) private readonly cash: CashService,
  ) {}

  @Get()
  async report(@Param('wid') wid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { workspace, list } = await this.scope(wid, user);
    const { period } = parse(z.object({ period: z.enum(['month', 'last', 'all']).default('month') }), query);
    if (!workspace.cashSince || !list.length) return { since: null, currency: this.cash.unit(list, workspace.displayUnit) };
    return this.cash.report(workspace.id, list, workspace.cashSince, period, workspace.displayUnit);
  }

  @Put('start')
  async start(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace } = await this.scope(wid, user);
    const { since } = parse(z.object({ since: day }), body);
    await this.db.update(workspaces).set({ cashSince: since }).where(eq(workspaces.id, workspace.id));
    return { ok: true };
  }

  @Post('entries') @HttpCode(200)
  async add(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace, list } = await this.scope(wid, user);
    const input = parse(entry, body);
    await this.db.insert(expenses).values({
      ...input, amount: String(input.amount), workspaceId: workspace.id, currency: this.cash.unit(list, workspace.displayUnit),
    });
    return { ok: true };
  }

  /** Ends a monthly payment: what was already paid stays. */
  @Patch('entries/:id')
  async end(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace } = await this.scope(wid, user);
    const { until } = parse(z.object({ until: day }), body);
    await this.db.update(expenses).set({ until }).where(and(eq(expenses.workspaceId, workspace.id), eq(expenses.id, parse(uuid, id))));
    return { ok: true };
  }

  @Delete('entries/:id')
  async remove(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User) {
    const { workspace } = await this.scope(wid, user);
    await this.db.delete(expenses).where(and(eq(expenses.workspaceId, workspace.id), eq(expenses.id, parse(uuid, id))));
    return { ok: true };
  }

  @Post('cheques') @HttpCode(200)
  async addCheque(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace, list } = await this.scope(wid, user);
    const input = parse(cheque, body);
    const taken = input.direction === 'in';
    await this.db.insert(cheques).values({
      ...input, workspaceId: workspace.id, currency: this.cash.unit(list, workspace.displayUnit), amount: String(input.amount),
      kind: taken ? null : input.kind, cost: taken && input.cost !== null ? String(input.cost) : null,
    });
    return { ok: true };
  }

  /** Says what became of a cheque. */
  @Patch('cheques/:id')
  async settle(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace, list } = await this.scope(wid, user);
    const input = parse(state, body);
    const own = and(eq(cheques.workspaceId, workspace.id), eq(cheques.id, parse(uuid, id)));
    const [found] = await this.db.select().from(cheques).where(own);
    if (!found) throw new NotFoundException('پیدا نشد');
    if (input.status === 'spent' && found.direction !== 'in') throw new BadRequestException('فقط چک دریافتی را می‌شود خرج کرد');
    const zone = list[0]?.timezone.includes('/') ? list[0].timezone : 'Asia/Tehran';
    const today = new Date().toLocaleDateString('en-CA', { timeZone: zone });
    // One marked late cleared on its due date; one that was waiting when counting began cleared since then.
    const on = input.status === 'cleared' && found.due < today
      ? (workspace.cashSince && found.due < workspace.cashSince ? workspace.cashSince : found.due) : today;
    await this.db.update(cheques).set({
      status: input.status, statusOn: input.status === 'pending' ? null : on,
      spentTo: input.status === 'spent' ? input.spentTo : null, spentKind: input.status === 'spent' ? input.spentKind : null,
    }).where(own);
    return { ok: true };
  }

  @Delete('cheques/:id')
  async removeCheque(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User) {
    const { workspace } = await this.scope(wid, user);
    await this.db.delete(cheques).where(and(eq(cheques.workspaceId, workspace.id), eq(cheques.id, parse(uuid, id))));
    return { ok: true };
  }

  private async scope(wid: string, user: User) {
    const workspaceId = parse(uuid, wid);
    const viewer = await this.access.rights(workspaceId, user.id);
    if (!viewer.sections.includes('profit') || viewer.hideAmounts) throw new ForbiddenException('به این بخش دسترسی ندارید');
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
    if (!workspace) throw new NotFoundException('پیدا نشد');
    const every = await this.db.select().from(stores).where(eq(stores.workspaceId, workspaceId)).orderBy(stores.createdAt);
    const visible = await this.access.visibleStores(workspaceId, user.id);
    if (visible.length < every.length) throw new ForbiddenException('این بخش برای کسی است که همهٔ فروشگاه‌ها را می‌بیند');
    return { workspace, list: every };
  }
}
