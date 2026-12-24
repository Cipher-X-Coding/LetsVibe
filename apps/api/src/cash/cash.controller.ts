import {
  Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { expenses, stores, workspaces } from '../db/schema.js';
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
