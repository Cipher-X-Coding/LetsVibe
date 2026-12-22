import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Query, UseGuards,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { stores } from '../db/schema.js';
import { parse, uuid } from '../validation.js';
import { AccessService } from '../workspaces/access.js';
import { PRESETS, UNITS } from './periods.js';
import { ReportService } from './report.service.js';

const day = z.iso.date('تاریخ معتبر نیست');
const reportQuery = z.object({
  preset: z.enum(PRESETS).default('month'),
  from: day.optional(),
  to: day.optional(),
  compare: z.enum(['previous', 'year']).default('previous'),
  unit: z.enum(UNITS).optional(),
  currency: z.string().max(10).optional(),
}).refine(
  (q) => q.preset !== 'custom' || (q.from && q.to && q.from <= q.to && q.from >= '2000-01-01' && q.to <= '2100-01-01'),
  'بازهٔ تاریخ معتبر نیست',
).refine(
  (q) => q.unit !== 'hour' || ['today', 'yesterday'].includes(q.preset) || (q.preset === 'custom' && q.from === q.to),
  'نمای ساعتی فقط برای یک روز است',
);

const settings = z.object({
  saleStatuses: z.array(z.string().regex(/^[a-z0-9_-]{1,60}$/)).min(1, 'حداقل یک وضعیت را انتخاب کنید').max(30),
  displayUnit: z.enum(['IRT', 'IRR']).nullable(),
});

@UseGuards(AuthGuard)
@Controller('api/workspaces/:wid/stores/:sid')
export class ReportsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(ReportService) private readonly reports: ReportService,
  ) {}

  @Get('report')
  async report(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const workspaceId = parse(uuid, wid);
    const storeId = parse(uuid, sid);
    const sections = await this.access.sections(workspaceId, user.id);
    if (!sections.includes('overview')) throw new ForbiddenException('به این بخش دسترسی ندارید');
    const visible = await this.access.visibleStores(workspaceId, user.id);
    if (!visible.some((s) => s.id === storeId)) throw new NotFoundException('پیدا نشد');
    const input = parse(reportQuery, query);
    const [store] = await this.db.select().from(stores).where(eq(stores.id, storeId));
    if (!store) throw new BadRequestException('پیدا نشد');
    return this.reports.report(store, input);
  }

  @Get('settings')
  async read(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User) {
    const store = await this.owned(wid, sid, user);
    const { rows } = await this.db.$client.query<{ status: string }>(
      'select distinct status from orders where store_id = $1 and not deleted', [store.id],
    );
    return {
      saleStatuses: store.saleStatuses, displayUnit: store.displayUnit, currency: store.currency,
      seenStatuses: rows.map((r) => r.status),
    };
  }

  @Patch('settings')
  async update(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const store = await this.owned(wid, sid, user);
    await this.db.update(stores).set(parse(settings, body)).where(eq(stores.id, store.id));
    return { ok: true };
  }

  private async owned(wid: string, sid: string, user: User) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    const [store] = await this.db.select().from(stores)
      .where(and(eq(stores.workspaceId, wid), eq(stores.id, parse(uuid, sid))));
    if (!store) throw new NotFoundException('پیدا نشد');
    return store;
  }
}
