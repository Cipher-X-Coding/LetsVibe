import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put, Query, StreamableFile, UseGuards,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { cheques, deposits, expenses, stores, workspaces } from '../db/schema.js';
import { toXlsx } from '../reports/files.js';
import { parse, uuid } from '../validation.js';
import { AccessService } from '../workspaces/access.js';
import { matching } from '../reports/breakdown.service.js';
import { AD_CHANNELS, type AdChannel } from '../reports/channels.js';
import { localDate } from '../reports/timezone.js';
import { CATEGORIES, CHEQUE_KINDS, ENTRY_KINDS, INCOMING, type Category, type ChequeKind, type EntryKind } from './categories.js';
import { booksTables } from './books.js';
import { CashService } from './cash.service.js';

const day = z.iso.date('تاریخ معتبر نیست').refine((d) => d >= '2000-01-01' && d <= '2100-01-01', 'تاریخ معتبر نیست');
const amount = z.number('مبلغ را بنویسید').positive('مبلغ را بنویسید').max(1e15);
const category = z.enum(Object.keys(CATEGORIES) as [Category, ...Category[]]).default('');
const party = z.string().trim().max(80, 'نام حداکثر ۸۰ حرف است');
const channel = z.string().trim().max(40);
/** The channel an advertising expense bought; '' when not said. */
const source = z.enum(['', ...Object.keys(AD_CHANNELS) as AdChannel[]]);
/** The gateway group to report on; '' is what is in none, and leaving it out is everything. */
const picked = channel.transform(matching).optional();
const entry = z.object({
  title: z.string().trim().min(1, 'بنویسید بابت چیست').max(80, 'نام حداکثر ۸۰ حرف است'),
  amount,
  kind: z.enum(Object.keys(ENTRY_KINDS) as [EntryKind, ...EntryKind[]]),
  category,
  monthly: z.boolean(),
  date: day,
  /** Given for one bought on account. */
  due: day.nullable().default(null),
  party: party.default(''),
  channel: channel.default(''),
  vat: z.number().min(0).max(1e15).default(0),
  source: source.default(''),
}).refine((e) => e.vat < e.amount, 'مالیات باید از مبلغ کمتر باشد').refine((e) => !e.due || ['expense', 'purchase', 'asset'].includes(e.kind), 'نسیه فقط برای خرید و هزینه است')
  .refine((e) => !e.due || !e.monthly, 'نسیه ماهانه نمی‌شود')
  .refine((e) => !e.due || e.party, 'بنویسید به چه کسی بدهکارید');
const change = z.object({ until: day.optional(), category: category.removeDefault().optional(), channel: channel.optional(), source: source.optional() });
const payment = z.object({
  method: z.enum(['cash', 'cheque', 'endorsed']),
  /** Less than the whole leaves the rest owed. */
  amount: amount.optional(),
  due: day.optional(),
}).refine((p) => p.method !== 'cheque' || p.due, 'سررسید چک را انتخاب کنید');
const cheque = z.object({
  direction: z.enum(['in', 'out']),
  amount,
  party: party.min(1, 'طرف حساب را بنویسید'),
  number: z.string().trim().max(30, 'شمارهٔ چک حداکثر ۳۰ نویسه است').default(''),
  issued: day,
  due: day,
  kind: z.enum([...Object.keys(CHEQUE_KINDS) as [ChequeKind, ...ChequeKind[]], ...INCOMING as ['capital', 'loan']]).nullable().default(null),
  category,
  cost: z.number().min(0).max(1e15).nullable().default(null),
  channel: channel.default(''),
  vat: z.number().min(0).max(1e15).default(0),
}).refine((c) => c.vat < c.amount, 'مالیات باید از مبلغ کمتر باشد').refine((c) => (c.direction === 'in' ? !c.kind || INCOMING.includes(c.kind) : c.kind && !INCOMING.includes(c.kind)), 'بابت چک را انتخاب کنید');
const state = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['pending', 'cleared', 'bounced']) }),
  z.object({
    status: z.literal('spent'),
    spentTo: party.min(1, 'بنویسید چک را به چه کسی دادید'),
    spentKind: z.enum(Object.keys(CHEQUE_KINDS) as [ChequeKind, ...ChequeKind[]]),
    category,
  }),
]);

const span = z.object({ months: z.coerce.number().int().min(1).max(24).default(6), channel: picked });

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
    const { period, channel } = parse(z.object({ period: z.enum(['month', 'last', 'all']).default('month'), channel: picked }), query);
    if (!workspace.cashSince || !list.length) return { since: null, currency: this.cash.unit(list, workspace.displayUnit) };
    return this.cash.report(workspace.id, list, workspace.cashSince, period, workspace.displayUnit, undefined, channel);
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
      ...input, category: input.kind === 'expense' ? input.category : '', source: input.kind === 'expense' && input.category === 'ads' ? input.source : '', amount: String(input.amount),
      vat: String(['expense', 'purchase', 'asset'].includes(input.kind) ? input.vat : 0), workspaceId: workspace.id, currency: this.cash.unit(list, workspace.displayUnit),
    });
    return { ok: true };
  }

  /** Ends a monthly payment, keeping what was already paid, or files an expense under another category. */
  @Patch('entries/:id')
  async change(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace } = await this.scope(wid, user);
    const input = parse(change, body);
    if (input.until === undefined && input.category === undefined && input.channel === undefined && input.source === undefined) throw new BadRequestException('چیزی برای تغییر نیست');
    await this.db.update(expenses).set(input).where(and(eq(expenses.workspaceId, workspace.id), eq(expenses.id, parse(uuid, id))));
    return { ok: true };
  }

  /** Pays off something bought on account. */
  @Post('entries/:id/pay') @HttpCode(200)
  async pay(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace, list } = await this.scope(wid, user);
    const input = parse(payment, body);
    const today = this.today(list);
    await this.db.transaction(async (tx) => {
      const [found] = await tx.select().from(expenses)
        .where(and(eq(expenses.workspaceId, workspace.id), eq(expenses.id, parse(uuid, id)))).for('update');
      if (!found) throw new NotFoundException('پیدا نشد');
      if (!found.due || found.paidOn) throw new BadRequestException('این مورد بدهی باز نیست');
      const owed = Number(found.amount);
      // The amount is told in the unit shown, which may not be the one it was written in.
      const unit = this.cash.unit(list, workspace.displayUnit);
      const rate = found.currency === unit ? 1 : found.currency === 'IRR' ? 10 : 0.1;
      const paid = input.amount === undefined ? owed : input.amount * rate;
      if (paid > owed + 0.001) throw new BadRequestException('مبلغ از بدهی بیشتر است');
      const { id: _, createdAt: __, ...copy } = found;
      // A part payment is split off, so each part keeps its own day of payment.
      if (paid < owed - 0.001) {
        // The tax within it is split the same way.
        const tax = Math.round(Number(found.vat) * paid / owed * 1e4) / 1e4;
        await tx.update(expenses).set({ amount: String(owed - paid), vat: String(Number(found.vat) - tax) }).where(eq(expenses.id, found.id));
        await tx.insert(expenses).values({ ...copy, amount: String(paid), vat: String(tax), paidOn: today, paidBy: input.method });
      } else await tx.update(expenses).set({ paidOn: today, paidBy: input.method }).where(eq(expenses.id, found.id));
      if (input.method === 'cheque') {
        await tx.insert(cheques).values({
          workspaceId: workspace.id, direction: 'out', kind: 'settlement', party: found.party, amount: String(paid), channel: found.channel,
          currency: found.currency, issued: today, due: input.due!,
        });
      }
    });
    return { ok: true };
  }

  /** Says a payment on account was not made after all; a cheque written for it is removed by hand. */
  @Post('entries/:id/unpay') @HttpCode(200)
  async unpay(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User) {
    const { workspace } = await this.scope(wid, user);
    await this.db.update(expenses).set({ paidOn: null, paidBy: null })
      .where(and(eq(expenses.workspaceId, workspace.id), eq(expenses.id, parse(uuid, id))));
    return { ok: true };
  }

  /** What the business had and owed besides money when counting began. */
  @Put('openings')
  async openings(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace, list } = await this.scope(wid, user);
    const value = z.number().min(0).max(1e15);
    const input = parse(z.object({ assets: value, loans: value }), body);
    await this.db.update(workspaces).set({ openings: { ...input, currency: this.cash.unit(list, workspace.displayUnit) } })
      .where(eq(workspaces.id, workspace.id));
    return { ok: true };
  }

  @Post('deposits') @HttpCode(200)
  async deposit(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace, list } = await this.scope(wid, user);
    const input = parse(z.object({ gateway: party.min(1, 'درگاه را انتخاب کنید'), amount, date: day }), body);
    await this.db.insert(deposits).values({
      ...input, amount: String(input.amount), workspaceId: workspace.id, currency: this.cash.unit(list, workspace.displayUnit),
    });
    return { ok: true };
  }

  @Delete('deposits/:id')
  async removeDeposit(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User) {
    const { workspace } = await this.scope(wid, user);
    await this.db.delete(deposits).where(and(eq(deposits.workspaceId, workspace.id), eq(deposits.id, parse(uuid, id))));
    return { ok: true };
  }

  @Get('books')
  async books(@Param('wid') wid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { workspace, list } = await this.scope(wid, user);
    const { months, channel } = parse(span, query);
    if (!workspace.cashSince || !list.length) return { since: null, currency: this.cash.unit(list, workspace.displayUnit) };
    return this.cash.books(workspace.id, list, workspace.cashSince, months, workspace.displayUnit, undefined, channel);
  }

  /** Every report in one workbook, for the accountant. */
  @Get('books/export')
  async export(@Param('wid') wid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { workspace, list, viewer } = await this.scope(wid, user);
    if (!viewer.sections.includes('export')) throw new ForbiddenException('اجازهٔ خروجی گرفتن ندارید');
    const { months, channel } = parse(span, query);
    if (!workspace.cashSince || !list.length) throw new BadRequestException('اول تاریخ شروع را در «موجودی نقدی» تعیین کنید');
    const books = await this.cash.books(workspace.id, list, workspace.cashSince, months, workspace.displayUnit, undefined, channel);
    return new StreamableFile(await toXlsx(booksTables(books)), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="ravand-accounting-${books.today}.xlsx"`,
    });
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
    const expense = input.kind === 'expense';
    await this.db.insert(cheques).values({
      ...input, category: expense ? input.category : '', workspaceId: workspace.id, currency: this.cash.unit(list, workspace.displayUnit), amount: String(input.amount),
      cost: taken && !input.kind && input.cost !== null ? String(input.cost) : null,
      vat: String((taken ? !input.kind : ['expense', 'purchase', 'asset'].includes(input.kind!)) ? input.vat : 0),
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
    const today = this.today(list);
    // One marked late cleared on its due date; one that was waiting when counting began cleared since then.
    const on = input.status === 'cleared' && found.due < today
      ? (workspace.cashSince && found.due < workspace.cashSince ? workspace.cashSince : found.due) : today;
    await this.db.update(cheques).set({
      ...(input.status === 'spent' && input.spentKind === 'expense' ? { category: input.category } : {}),
      status: input.status, statusOn: input.status === 'pending' ? null : on,
      spentTo: input.status === 'spent' ? input.spentTo : null, spentKind: input.status === 'spent' ? input.spentKind : null,
    }).where(own);
    return { ok: true };
  }

  @Patch('cheques/:id/channel')
  async file(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User, @Body() body: unknown) {
    const { workspace } = await this.scope(wid, user);
    const input = parse(z.object({ channel }), body);
    await this.db.update(cheques).set(input).where(and(eq(cheques.workspaceId, workspace.id), eq(cheques.id, parse(uuid, id))));
    return { ok: true };
  }

  @Delete('cheques/:id')
  async removeCheque(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User) {
    const { workspace } = await this.scope(wid, user);
    await this.db.delete(cheques).where(and(eq(cheques.workspaceId, workspace.id), eq(cheques.id, parse(uuid, id))));
    return { ok: true };
  }

  private today(list: (typeof stores.$inferSelect)[]) {
    const clock = new Date();
    // Workspace entries have no store zone; use the latest store calendar day,
    // matching CashService's aggregate reporting day.
    return list.map((store) => localDate(store.timezone ?? 'UTC', clock)).sort().at(-1)
      ?? localDate('UTC', clock);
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
    return { workspace, list: every, viewer };
  }
}
