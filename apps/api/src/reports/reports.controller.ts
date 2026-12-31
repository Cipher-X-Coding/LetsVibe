import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Put,
  Query, StreamableFile, UseGuards,
} from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { AuthGuard, CurrentUser, type User } from '../auth/session.js';
import { DB, type Db } from '../db/db.js';
import { dashboardPreferences, members, occasions, stores, users, workspacePeople, workspaces } from '../db/schema.js';
import { renameChannels } from '../cash/channels.js';
import { parse, uuid } from '../validation.js';
import { AccessService } from '../workspaces/access.js';
import type { Section } from '../workspaces/sections.js';
import { ALERT_KINDS, AlertService } from './alerts.service.js';
import { ClearanceService } from './clearance.service.js';
import { BreakdownService, DIMENSIONS, gatewayGroups, groupTotals, matching, normalize } from './breakdown.service.js';
import { CustomerService, SEGMENTS } from './customers.service.js';
import { ExportService, jalaliDate } from './export.service.js';
import { OrderInsightService } from './orders.service.js';
import { StockService } from './stock.service.js';
import { ArrivalService } from './arrivals.service.js';
import { ProfitService } from './profit.service.js';
import { toCsv, toXlsx, type Table } from './files.js';
import { redactBreakdown, redactCustomers, redactGateways, redactHeatmap, redactOccasions, redactReport } from './redact.js';
import { dayNumber, monthLength, MONTHS, toJalali } from './jalali.js';
import { monthGoal } from './goal.js';
import { SourceService } from './sources.service.js';
import { OCCASIONS } from './occasions.js';
import { PRESETS, UNITS } from './periods.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';
import { CHANGE_METRICS, DashboardService } from './dashboard.service.js';
import {
  commonDashboardWidgets, DASHBOARD_WIDGETS, DEFAULT_DASHBOARD_WIDGETS,
  selectedDashboardWidgets,
} from './dashboard-preferences.js';
import { TimeService } from './time.service.js';
import {
  CATEGORY_SHARE_BASES, CategoryShareConfigurationError, categorySharePersonKey, categoryShareTotalIs100, categoryShareRows,
  sharePersonKey, type CategorySharePerson,
} from './category-shares.js';

const day = z.iso.date('تاریخ معتبر نیست');
/** How long an order of goods takes to come, and how long it should then last. */
const buying = z.object({
  lead: z.coerce.number().int().min(1).max(180).default(7),
  cover: z.coerce.number().int().min(7).max(180).default(30),
});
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

/** A monthly goal can be money, pieces of goods, or both. Empty goals are omitted by the settings screen. */
const goalTarget = z.object({
  amount: z.number().positive('هدف فروش باید بیشتر از صفر باشد').max(1e15, 'هدف فروش خیلی بزرگ است').optional(),
  currency: z.string().min(1).max(10).optional(),
  quantity: z.number().positive('هدف تعداد کالا باید بیشتر از صفر باشد').max(1e9, 'هدف تعداد کالا خیلی بزرگ است').optional(),
}).refine((t) => t.amount !== undefined || t.quantity !== undefined, 'یکی از هدف‌ها را بنویسید')
  .refine((t) => t.amount === undefined || !!t.currency, 'واحد پول هدف فروش را مشخص کنید');

const categoryShare = z.object({
  // `userId` keeps existing allocations working; `personId` also names a
  // predefined person who has not accepted an invitation yet.
  userId: uuid.optional(),
  personId: uuid.optional(),
  basis: z.enum(CATEGORY_SHARE_BASES),
  percent: z.number().finite().min(0, 'درصد باید بین ۰ تا ۱۰۰ باشد').max(100, 'درصد باید بین ۰ تا ۱۰۰ باشد'),
}).refine((share) => !!share.userId !== !!share.personId, 'یکی از شناسهٔ شخص یا کاربر را مشخص کنید');

const paymentGroup = z.object({
  name: z.string().trim().min(1, 'برای هر دسته نام بنویسید').max(40, 'نام دسته حداکثر ۴۰ حرف است'),
  gateways: z.array(z.string().min(1).max(200)).min(1, 'برای هر دسته حداقل یک درگاه انتخاب کنید').max(50),
  target: goalTarget.nullable().optional(),
  // An empty array disables sharing for this group. A non-empty split must
  // account for exactly 100 percent and name each person only once.
  shares: z.array(categoryShare).max(1000).optional(),
}).refine((group) => {
  if (!group.shares?.length) return true;
  if (new Set(group.shares.map(sharePersonKey)).size !== group.shares.length) return false;
  return categoryShareTotalIs100(group.shares);
}, 'مجموع درصد سهم افراد هر دسته باید ۱۰۰ و هر شخص فقط یک بار باشد');

const settings = z.object({
  saleStatuses: z.array(z.string().regex(/^[a-z0-9_-]{1,60}$/)).min(1, 'حداقل یک وضعیت را انتخاب کنید').max(30),
  displayUnit: z.enum(['IRT', 'IRR']).nullable(),
  paymentGroups: z.array(paymentGroup).max(20)
    .refine((g) => new Set(g.map((x) => matching(normalize(x.name)))).size === g.length, 'نام دو دسته یکی است')
    .refine((g) => {
      const all = g.flatMap((x) => x.gateways.map(matching));
      return new Set(all).size === all.length;
    }, 'هر درگاه فقط در یک دسته می‌تواند باشد')
    .optional(),
  /** Null opens on all gateways; an empty string opens on ungrouped gateways. */
  defaultChannel: z.string().max(100).nullable().optional(),
  groupsOnDashboard: z.boolean().optional(),
  alerts: z.object({
    off: z.array(z.enum(ALERT_KINDS)).max(ALERT_KINDS.length),
    delayedDays: z.union([z.literal(2), z.literal(3), z.literal(5), z.literal(7)]),
  }).optional(),
  monthlyTarget: z.object({
    amount: z.number().positive('هدف فروش باید بیشتر از صفر باشد').max(1e15, 'هدف فروش خیلی بزرگ است'),
    currency: z.string().min(1).max(10),
  }).nullable().optional(),
  monthlyQuantityTarget: z.number().positive('هدف تعداد کالا باید بیشتر از صفر باشد').max(1e9, 'هدف تعداد کالا خیلی بزرگ است').nullable().optional(),
  gatewayFees: z.array(z.object({
    gateway: z.string().min(1).max(200),
    percent: z.number().min(0, 'کارمزد باید بین ۰ تا ۱۰۰ درصد باشد').max(100, 'کارمزد باید بین ۰ تا ۱۰۰ درصد باشد'),
    tax: z.number().min(0, 'مالیات باید بین ۰ تا ۱۰۰ درصد باشد').max(100, 'مالیات باید بین ۰ تا ۱۰۰ درصد باشد').default(0),
    stages: z.array(z.object({
      share: z.number().positive('سهم هر مرحله باید بیشتر از صفر باشد').max(100),
      months: z.number().int().min(0).max(12),
      day: z.number().int().min(1).max(31),
    })).max(4).default([])
      .refine((s) => !s.length || Math.abs(s.reduce((n, x) => n + x.share, 0) - 100) < 0.01, 'جمع سهم مرحله‌های تسویه باید ۱۰۰ درصد باشد'),
    earlier: z.array(z.object({
      before: z.iso.date('تاریخ تغییر کارمزد معتبر نیست'),
      percent: z.number().min(0, 'کارمزد باید بین ۰ تا ۱۰۰ درصد باشد').max(100, 'کارمزد باید بین ۰ تا ۱۰۰ درصد باشد'),
      tax: z.number().min(0, 'مالیات باید بین ۰ تا ۱۰۰ درصد باشد').max(100, 'مالیات باید بین ۰ تا ۱۰۰ درصد باشد').default(0),
    }).refine((e) => e.percent + e.tax <= 100, 'کارمزد و مالیات با هم بیشتر از ۱۰۰ درصد است')).max(20)
      .refine((e) => new Set(e.map((x) => x.before)).size === e.length, 'دو تغییر کارمزد یک تاریخ دارند')
      .default([]),
  }).refine((f) => f.percent + f.tax <= 100, 'کارمزد و مالیات با هم بیشتر از ۱۰۰ درصد است')).max(100)
    .refine((f) => new Set(f.map((x) => matching(x.gateway))).size === f.length, 'کارمزد یک درگاه دو بار آمده است')
    .optional(),
});

const dashboardSelection = z.object({
  widgets: z.array(z.enum(DASHBOARD_WIDGETS)).max(DASHBOARD_WIDGETS.length)
    .transform((widgets) => [...new Set(widgets)]),
});

/** A gateway group to narrow a report to; empty for gateways in no group. */
const gatewayGroup = z.string().max(100).optional();

/** The gateway group the whole dashboard is narrowed to, by name; empty for gateways in no group. */
const narrowed = z.object({ channel: z.string().max(100).optional() });
type ChannelStore = { paymentGroups: { name: string; gateways: string[] }[]; groupsOnDashboard: boolean };
type Grouped = ReportStore & ChannelStore;

const lateKind = z.enum(['slipping', 'due']).default('slipping');

const dates = {
  from: day.refine((d) => d >= '2000-01-01' && d <= '2100-01-01', 'تاریخ معتبر نیست'),
  to: day.refine((d) => d >= '2000-01-01' && d <= '2100-01-01', 'تاریخ معتبر نیست'),
};
// A year is the longest sensible campaign.
const ordered = (d: { from: string; to: string }) => d.from <= d.to && Date.parse(d.to) - Date.parse(d.from) <= 366 * 86_400_000;
const custom = z.object({ name: z.string().trim().min(2, 'نام باید حداقل ۲ حرف باشد').max(60), ...dates })
  .refine(ordered, 'بازهٔ تاریخ معتبر نیست');
const correction = z.object({ year: z.number().int().min(1300).max(2100), ...dates }).refine(ordered, 'بازهٔ تاریخ معتبر نیست');
const builtin = z.enum(OCCASIONS.map((o) => o.key) as [string, ...string[]], 'پیدا نشد');

/** `:sid` is a store id, or `all` for every store the user may see. */
@UseGuards(AuthGuard)
@Controller('api/workspaces/:wid')
export class ReportsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(ReportService) private readonly reports: ReportService,
    @Inject(DashboardService) private readonly dashboard: DashboardService,
    @Inject(BreakdownService) private readonly breakdowns: BreakdownService,
    @Inject(CustomerService) private readonly people: CustomerService,
    @Inject(OrderInsightService) private readonly insights: OrderInsightService,
    @Inject(TimeService) private readonly time: TimeService,
    @Inject(ProfitService) private readonly profits: ProfitService,
    @Inject(StockService) private readonly stocks: StockService,
    @Inject(ArrivalService) private readonly deliveries: ArrivalService,
    @Inject(AlertService) private readonly watch: AlertService,
    @Inject(ClearanceService) private readonly idle: ClearanceService,
    @Inject(ExportService) private readonly exports: ExportService,
    @Inject(SourceService) private readonly ways: SourceService,
  ) {}

  /** What is unlike usual, shown on the dashboard. */
  @Get('stores/:sid/alerts')
  async alerts(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User) {
    const { list, viewer } = await this.scope(wid, sid, user, 'overview');
    return this.watch.alerts(list, viewer.sections.includes('breakdown'), new Date(), viewer.sections.includes('lookup'));
  }

  /** The current user's own layout choices; no other person's preferences are returned. */
  @Get('dashboard/preferences')
  async ownDashboardPreferences(@Param('wid') wid: string, @CurrentUser() user: User) {
    const workspaceId = parse(uuid, wid);
    const visible = await this.access.visibleStores(workspaceId, user.id);
    const ids = visible.map((store) => store.id);
    if (!ids.length) return { preferences: {}, combined: [...DEFAULT_DASHBOARD_WIDGETS], defaults: {}, combinedDefault: '*' };
    const [rows, preferences, viewer] = await Promise.all([
      this.db.select({
        id: stores.id, defaultChannel: stores.defaultChannel, paymentGroups: stores.paymentGroups,
        groupsOnDashboard: stores.groupsOnDashboard,
      }).from(stores).where(inArray(stores.id, ids)),
      this.db.select().from(dashboardPreferences).where(and(
        eq(dashboardPreferences.workspaceId, workspaceId), eq(dashboardPreferences.userId, user.id),
        inArray(dashboardPreferences.storeId, ids),
      )),
      this.access.rights(workspaceId, user.id),
    ]);
    const byStore = new Map(preferences.map((row) => [row.storeId, row]));
    const defaults = Object.fromEntries(rows.map((store) => [store.id, this.defaultChannelFor(store, viewer.sections)]));
    const choices = rows.map((store) => defaults[store.id]!);
    return {
      preferences: Object.fromEntries(ids.map((id) => [id, selectedDashboardWidgets(byStore.get(id))])),
      combined: commonDashboardWidgets(ids.map((id) => byStore.get(id))),
      defaults,
      // A combined view can only open on one group when every visible store
      // agrees; otherwise the safe and useful choice is the whole business.
      combinedDefault: choices.length && choices.every((choice) => choice === choices[0]) ? choices[0] : '*',
    };
  }

  /** Product pictures for the lists. Any member may see them, of the stores they see. */
  @Get('stores/:sid/images')
  async images(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User) {
    const { list } = await this.scope(wid, sid, user);
    return this.stocks.images(list.map((s) => s.id));
  }

  /** Stock that has not sold lately. Costs belong to the profit section. */
  @Get('stores/:sid/clearance')
  async clearance(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'breakdown');
    const days = z.coerce.number().pipe(z.union([z.literal(30), z.literal(60), z.literal(90)])).default(60);
    const input = parse(z.object({
      window: days,
      discount: z.coerce.number().finite().min(0).max(100).optional(),
      quantity: z.coerce.number().finite().positive().max(1e9).optional(),
    }), query);
    const show = { amounts: !viewer.hideAmounts, costs: !viewer.hideAmounts && viewer.sections.includes('profit') };
    const scenario = input.discount !== undefined || input.quantity !== undefined
      ? { discount: input.discount ?? 0, quantity: input.quantity } : undefined;
    return this.idle.clearance(list, input.window, show, new Date(), list.length > 1 ? unit ?? undefined : undefined, scenario);
  }

  /** This Persian month's money and piece goals, including each configured gateway group. */
  @Get('stores/:sid/target')
  async target(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'overview');
    const goal = await monthGoal(this.reports, list, unit);
    if (!goal) return { month: null };
    const { data, goals } = goal;
    const from = dayNumber(data.period.from);
    const primary = goals.find((g) => g.key === 'store:amount') ?? goals[0]!;
    const visible = (g: typeof primary) => ({
      key: g.key, name: g.name, metric: g.metric, percent: g.percent,
      ...(g.metric === 'amount' ? { currency: g.currency } : {}),
      ...(viewer.hideAmounts && g.metric === 'amount' ? {} : { target: g.target, achieved: g.achieved }),
      ...(g.stores.length > 1 ? { stores: g.stores } : {}),
    });
    return {
      month: {
        name: MONTHS[toJalali(from).month - 1]!, passed: dayNumber(data.period.to) - from + 1, length: monthLength(from),
        // Keep the original whole-store money fields for older clients.
        percent: primary.percent,
        ...(primary.metric === 'amount' ? { currency: primary.currency } : {}),
        ...(viewer.hideAmounts && primary.metric === 'amount' ? {} : { target: primary.target, achieved: primary.achieved }),
        goals: goals.map(visible),
      },
    };
  }

  /** Why the selected dashboard figure moved, with only the permitted drill-down. */
  @Get('stores/:sid/changes')
  async changes(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'overview');
    const asked = parse(reportQuery, query);
    const { metric } = parse(z.object({ metric: z.enum(CHANGE_METRICS).default('netSales') }), query);
    const channels = this.channels(list, viewer.sections);
    const { channel } = parse(narrowed, query);
    const picked = channels.length ? channel : undefined;
    const part = await this.narrow(list, picked);
    return this.dashboard.changes(part, asked, metric, new Date(), unit, {
      catalog: viewer.sections.includes('breakdown'),
      lookup: viewer.sections.includes('lookup'),
      amounts: !viewer.hideAmounts,
    });
  }

  /** Recent orders for the full-screen store display. */
  @Get('stores/:sid/display/orders')
  async displayOrders(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, viewer } = await this.scope(wid, sid, user, 'overview');
    const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(50).default(12) }), query);
    const { channel } = parse(narrowed, query);
    const lookup = viewer.sections.includes('lookup');
    if (!lookup) return { orders: [], lookup: false, catalog: false, amounts: false };
    const channels = this.channels(list, viewer.sections);
    const part = await this.narrow(list, channels.length ? channel : undefined);
    const orders = await this.reports.recentOrders(part, new Date(), {
      catalog: viewer.sections.includes('breakdown'),
      people: true,
      amounts: !viewer.hideAmounts,
      limit,
    });
    return { orders, lookup: true, catalog: viewer.sections.includes('breakdown'), amounts: !viewer.hideAmounts };
  }

  /** The purchased products and variations behind one dashboard chart point. */
  @Get('stores/:sid/report/items')
  async reportItems(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'overview');
    const asked = parse(reportQuery, query);
    const { bucket } = parse(z.object({ bucket: z.coerce.number().int().min(0).max(100_000) }), query);
    // Product names are catalog information, not something an overview-only
    // member should be able to enumerate through the chart.
    if (!viewer.sections.includes('breakdown')) return { catalog: false, items: [] };
    const channels = this.channels(list, viewer.sections);
    const { channel } = parse(narrowed, query);
    const part = await this.narrow(list, channels.length ? channel : undefined);
    const items = await this.reports.bucketItems(part, asked, new Date(), unit, bucket);
    return {
      catalog: true,
      items: items.map(({ amount, ...item }) => ({ ...item, ...(!viewer.hideAmounts ? { amount } : {}) })),
    };
  }

  /** Individual purchases behind one dashboard chart point. */
  @Get('stores/:sid/report/orders')
  async reportOrders(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'overview');
    const asked = parse(reportQuery, query);
    const { bucket } = parse(z.object({ bucket: z.coerce.number().int().min(0).max(100_000) }), query);
    // Product names remain catalog information; customer names additionally need lookup.
    if (!viewer.sections.includes('breakdown')) return { catalog: false, orders: [] };
    const channels = this.channels(list, viewer.sections);
    const { channel } = parse(narrowed, query);
    const part = await this.narrow(list, channels.length ? channel : undefined);
    const orders = await this.reports.bucketOrders(
      part, asked, new Date(), unit, bucket, viewer.sections.includes('lookup'),
    );
    return { catalog: true, orders };
  }

  @Get('stores/:sid/report')
  async report(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'overview');
    const asked = parse(reportQuery, query);
    const clock = new Date();
    const channels = this.channels(list, viewer.sections);
    const { channel } = parse(narrowed, query);
    const picked = channels.length ? channel : undefined;
    const part = await this.narrow(list, picked);
    const data = await this.reports.report(part, asked, clock, unit);
    const baseShown = { ...(viewer.hideAmounts ? redactReport(data) : data), channels };
    // Monetary shares are a profit report, not an overview-only field. Keep
    // them out entirely for members without that right or with hidden amounts.
    const memberShares = viewer.sections.includes('profit') && !viewer.hideAmounts
      ? await this.categoryShares(wid, part, asked, clock, unit, picked ?? null)
      : [];
    const shown = memberShares.length ? { ...baseShown, memberShares } : baseShown;
    // The owner's choice, so it needs no access to the breakdown section. One group alone has nothing to be set against.
    if (picked !== undefined || !list.some((s) => s.groupsOnDashboard && s.paymentGroups.length)) return shown;
    const payments = await this.breakdowns.breakdown(list, 'payment', asked, clock, unit);
    return { ...shown, paymentGroups: groupTotals((viewer.hideAmounts ? redactBreakdown(payments) : payments).rows as typeof payments.rows) };
  }

  /** Which way buyers came. Cost and profit are for those who see profit; advertising only against the whole business. */
  @Get('stores/:sid/sources')
  async sources(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'breakdown');
    const earns = viewer.sections.includes('profit') && !viewer.hideAmounts;
    const every = await this.db.select({ id: stores.id }).from(stores).where(eq(stores.workspaceId, parse(uuid, wid)));
    const data = await this.ways.sources(list, parse(reportQuery, query), new Date(), unit, earns && list.length === every.length ? wid : undefined);
    const rows = data.rows.map(({ profit, costedSales, unknownSales, sales, previousSales, campaigns, ...r }) => ({
      ...r,
      ...(viewer.hideAmounts ? {} : { sales, previousSales }),
      ...(earns ? { profit, unknownSales } : {}),
      campaigns: campaigns.map((c) => ({
        name: c.name, orders: c.orders, ...(viewer.hideAmounts ? {} : { sales: c.sales }), ...(earns ? { profit: c.profit } : {}),
      })),
    }));
    // Advertising belongs to the whole business, so one store of several cannot be set against it.
    return { ...data, rows, adsNeedAll: earns && list.length < every.length, addresses: list.map((s) => ({ name: s.name, url: s.url })) };
  }

  @Get('stores/:sid/breakdown')
  async breakdown(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'breakdown');
    const { by } = parse(z.object({ by: z.enum(DIMENSIONS).default('product') }), query);
    const data = await this.breakdowns.breakdown(list, by, parse(reportQuery, query), new Date(), unit);
    return viewer.hideAmounts ? redactBreakdown(data) : data;
  }

  @Get('stores/:sid/customers')
  async customers(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'breakdown');
    const { group } = parse(z.object({ group: gatewayGroup }), query);
    const data = await this.people.customers(list, parse(reportQuery, query), new Date(), unit, group, viewer.sections.includes('lookup'));
    return viewer.hideAmounts ? redactCustomers(data) : data;
  }

  /** Names and phone numbers, so for the owner alone. */
  @Get('stores/:sid/customers/export')
  async customerList(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'breakdown');
    if (!viewer.owner) throw new ForbiddenException('فهرست مشتریان فقط برای مالک است');
    const { segment, group } = parse(z.object({ segment: z.enum(SEGMENTS.map((s) => s.key)), group: gatewayGroup }), query);
    const { shownCurrency, people } = await this.people.members(list, segment, parse(reportQuery, query), new Date(), unit, group);
    const money = shownCurrency === 'IRT' ? 'تومان' : shownCurrency === 'IRR' ? 'ریال' : shownCurrency;
    const body = await toXlsx([{ name: SEGMENTS.find((s) => s.key === segment)!.name, rows: [
      ['نام', 'موبایل', 'ایمیل', 'دفعات خرید', `مبلغ خرید (${money})`, 'آخرین خرید'],
      ...people.map((p) => [p.name, p.mobile, p.email, p.purchases, p.sales, jalaliDate(p.last)]),
    ] }]);
    return new StreamableFile(body, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="ravand-customers-${segment}.xlsx"`,
    });
  }

  @Get('stores/:sid/customers/first-products')
  async firstProducts(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'breakdown');
    const { group } = parse(z.object({ group: gatewayGroup }), query);
    const data = await this.people.firstProducts(list, parse(reportQuery, query), new Date(), unit, group);
    return viewer.hideAmounts ? { ...data, products: data.products.map(({ salesPerCustomer: _hidden, ...p }) => p) } : data;
  }

  /** Names and phone numbers, so for those who may look customers up. */
  @Get('stores/:sid/customers/slipping')
  async slipping(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'lookup');
    const { group, kind, rfm } = parse(z.object({ group: gatewayGroup, kind: lateKind, rfm: z.enum(['0', '1']).default('0') }), query);
    const data = await this.people.slipping(
      list, parse(reportQuery, query), new Date(), unit, group, kind, rfm === '1', !viewer.hideAmounts,
    );
    return viewer.hideAmounts ? { ...data, people: data.people.map(({ sales: _hidden, ...p }) => p) } : data;
  }

  /** The whole list as a file, like the other customer lists for the owner alone. */
  @Get('stores/:sid/customers/slipping/export')
  async slippingList(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'breakdown');
    if (!viewer.owner) throw new ForbiddenException('فهرست مشتریان فقط برای مالک است');
    const { group, kind } = parse(z.object({ group: gatewayGroup, kind: lateKind }), query);
    const { shownCurrency, people } = await this.people.slipping(list, parse(reportQuery, query), new Date(), unit, group, kind);
    const money = shownCurrency === 'IRT' ? 'تومان' : shownCurrency === 'IRR' ? 'ریال' : shownCurrency;
    const body = await toXlsx([{ name: kind === 'due' ? 'وقت خریدشان' : 'رو به رفتن', rows: [
      ['نام', 'موبایل', 'ایمیل', 'دفعات خرید', 'فاصلهٔ معمول (روز)', 'روز از آخرین خرید', 'آخرین خرید', 'کالاهای آخرین خرید', `مبلغ خرید (${money})`],
      ...people.map((p) => [p.name, p.mobile, p.email, p.purchases, p.every, p.ago, jalaliDate(p.last), p.items.join('، '), p.sales ?? 0]),
    ] }]);
    return new StreamableFile(body, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="ravand-${kind}-customers.xlsx"`,
    });
  }

  /** Names and phone numbers again. */
  @Get('stores/:sid/customers/troubled')
  async troubled(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'lookup');
    const data = await this.people.troubled(list, parse(reportQuery, query), new Date(), unit);
    return viewer.hideAmounts ? { ...data, people: data.people.map(({ refunded: _hidden, ...p }) => p) } : data;
  }

  /** Pieces only, so there is nothing to hide from members who may not see amounts. */
  @Get('stores/:sid/returns')
  async returns(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list } = await this.scope(wid, sid, user, 'breakdown');
    return this.insights.returns(list, parse(reportQuery, query), new Date());
  }

  @Get('stores/:sid/gateway-success')
  async gatewaySuccess(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'breakdown');
    const data = await this.insights.gateways(list, parse(reportQuery, query), new Date(), unit);
    return viewer.hideAmounts ? redactGateways(data) : data;
  }

  @Get('stores/:sid/together')
  async together(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list } = await this.scope(wid, sid, user, 'breakdown');
    return this.insights.together(list, parse(reportQuery, query));
  }

  /** Pieces only, so there is nothing to hide from members who may not see amounts. */
  @Get('stores/:sid/stock')
  async stock(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list } = await this.scope(wid, sid, user, 'breakdown');
    const { window } = parse(z.object({ window: z.coerce.number().pipe(z.union([z.literal(7), z.literal(30), z.literal(90)])).default(30) }), query);
    return this.stocks.stock(list, window);
  }

  /** What to buy; pieces only, like the stock. */
  @Get('stores/:sid/restock')
  async restock(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list } = await this.scope(wid, sid, user, 'breakdown');
    const { lead, cover } = parse(buying, query);
    return this.stocks.restock(list, lead, cover);
  }

  @Get('stores/:sid/restock/export')
  async restockFile(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list } = await this.scope(wid, sid, user, 'breakdown');
    const { lead, cover } = parse(buying, query);
    const { rows } = await this.stocks.restock(list, lead, cover);
    const body = await toXlsx([{ name: 'پیشنهاد خرید', rows: [
      ['کالا', 'رنگ یا سایز', 'تعداد پیشنهادی', 'موجودی', 'فروش روزانه', 'روز تا تمام شدن', 'فروشگاه'],
      ...rows.map((r) => [r.product, r.variation, r.suggested, r.quantity, r.perDay, r.daysLeft, r.storeName]),
    ] }]);
    return new StreamableFile(body, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="ravand-restock.xlsx"',
    });
  }

  /** Pieces and days only, like the stock. */
  @Get('stores/:sid/arrivals')
  async arrivals(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User) {
    const { list } = await this.scope(wid, sid, user, 'breakdown');
    return this.deliveries.report(list);
  }

  @Post('stores/:sid/arrivals') @HttpCode(200)
  async saveArrival(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const store = await this.ownStore(wid, sid, user);
    const pieces = z.number().finite().max(1e9);
    const input = parse(z.object({
      id: uuid.optional(), productId: z.number().int().optional(), variationId: z.number().int().optional(),
      date: day, received: pieces.positive('تعداد ورودی را بنویسید'), before: pieces.min(0).default(0),
    }).refine((v) => v.id || (v.productId !== undefined && v.variationId !== undefined), 'کالا مشخص نیست'), body);
    await this.deliveries.save(store, input);
    return { ok: true };
  }

  @Delete('stores/:sid/arrivals/:id')
  async removeArrival(@Param('wid') wid: string, @Param('sid') sid: string, @Param('id') id: string, @CurrentUser() user: User) {
    await this.deliveries.remove((await this.ownStore(wid, sid, user)).id, parse(uuid, id));
    return { ok: true };
  }

  private async ownStore(wid: string, sid: string, user: User) {
    const { list, viewer } = await this.scope(wid, parse(uuid, sid), user, 'breakdown');
    if (!viewer.owner) throw new ForbiddenException('اصلاح محموله‌ها فقط برای مالک است');
    return list[0]!;
  }

  /** Profit is money throughout, so there is no redacted form of it. */
  @Get('stores/:sid/profit')
  async profit(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'profit');
    if (viewer.hideAmounts) throw new ForbiddenException('گزارش سود برای کسی که مبلغ‌ها را نمی‌بیند در دسترس نیست');
    const { group } = parse(z.object({ group: gatewayGroup }), query);
    const asked = parse(reportQuery, query);
    const clock = new Date();
    const data = await this.profits.profit(list, asked, clock, unit, group);
    const memberShares = await this.categoryShares(wid, list, asked, clock, unit, data.group, data);
    return memberShares.length ? { ...data, memberShares } : data;
  }

  @Get('stores/:sid/heatmap')
  async heatmap(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'time');
    const data = await this.time.heatmap(list, parse(reportQuery, query), new Date(), unit);
    return viewer.hideAmounts ? redactHeatmap(data) : data;
  }

  @Get('stores/:sid/occasions')
  async occasionReport(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'time');
    const { currency } = parse(z.object({ currency: z.string().max(10).optional() }), query);
    const data = await this.time.occasions(wid, list, currency, new Date(), unit);
    return viewer.hideAmounts ? redactOccasions(data) : data;
  }

  /** `kind=report` is what the screens show; `kind=orders` is the list of sales behind it. */
  @Get('stores/:sid/export')
  async export(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Query() query: unknown) {
    const { list, unit, viewer } = await this.scope(wid, sid, user, 'export');
    const { kind, format } = parse(z.object({ kind: z.enum(['report', 'orders']), format: z.enum(['xlsx', 'csv']) }), query);
    const period = parse(reportQuery, query);
    const clock = new Date();
    const part = await this.narrow(list, this.channels(list, viewer.sections).length ? parse(narrowed, query).channel : undefined);
    // A CSV file holds one table: the orders themselves.
    const write = (tables: Table[]) => (format === 'xlsx' ? toXlsx(tables) : toCsv(kind === 'orders' ? tables.slice(0, 1) : tables));
    const body = kind === 'report'
      ? await write(await this.exports.report(part, period, viewer, clock, unit))
      : await this.exports.orders(part, period, viewer, clock, unit, write);
    return new StreamableFile(body, {
      type: format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8',
      disposition: `attachment; filename="ravand-${kind}-${await this.exports.today(list, period, clock)}.${format}"`,
    });
  }

  @Post('occasions')
  async addOccasion(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    await this.db.insert(occasions).values({ workspaceId: wid, ...parse(custom, body) });
    return { ok: true };
  }

  @Delete('occasions/:id')
  async removeOccasion(@Param('wid') wid: string, @Param('id') id: string, @CurrentUser() user: User) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    await this.db.delete(occasions).where(and(eq(occasions.workspaceId, wid), eq(occasions.id, parse(uuid, id))));
    return { ok: true };
  }

  /** The owner's dates for one year of a built-in occasion. */
  @Put('occasions/builtin/:key')
  async correct(@Param('wid') wid: string, @Param('key') key: string, @CurrentUser() user: User, @Body() body: unknown) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    const value = { workspaceId: wid, key: parse(builtin, key), name: '', ...parse(correction, body) };
    await this.db.insert(occasions).values(value)
      .onConflictDoUpdate({ target: [occasions.workspaceId, occasions.key, occasions.year], set: value });
    return { ok: true };
  }

  @Delete('occasions/builtin/:key/:year')
  async reset(@Param('wid') wid: string, @Param('key') key: string, @Param('year') year: string, @CurrentUser() user: User) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    await this.db.delete(occasions).where(and(
      eq(occasions.workspaceId, wid), eq(occasions.key, parse(builtin, key)),
      eq(occasions.year, parse(z.coerce.number().int(), year)),
    ));
    return { ok: true };
  }

  @Get('settings')
  async combined(@Param('wid') wid: string, @CurrentUser() user: User) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, wid));
    return { displayUnit: workspace!.displayUnit };
  }

  @Patch('settings')
  async saveCombined(@Param('wid') wid: string, @CurrentUser() user: User, @Body() body: unknown) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    await this.db.update(workspaces).set(parse(z.object({ displayUnit: z.enum(['IRT', 'IRR']) }), body))
      .where(eq(workspaces.id, wid));
    return { ok: true };
  }

  @Get('stores/:sid/settings')
  async read(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User) {
    const store = await this.owned(wid, sid, user);
    const { rows } = await this.db.$client.query<{ status: string }>(
      'select distinct status from orders where store_id = $1 and not deleted', [store.id],
    );
    const gateways = await this.db.$client.query<{ name: string }>(
      'select distinct payment_method as name from orders where store_id = $1 and not deleted', [store.id],
    );
    return {
      saleStatuses: store.saleStatuses, displayUnit: store.displayUnit, currency: store.currency,
      seenStatuses: rows.map((r) => r.status),
      paymentGroups: store.paymentGroups,
      defaultChannel: store.defaultChannel,
      groupsOnDashboard: store.groupsOnDashboard,
      sharePeople: await this.workspacePeople(store.workspaceId),
      gatewayFees: store.gatewayFees,
      alerts: store.alerts,
      monthlyTarget: store.monthlyTarget,
      monthlyQuantityTarget: store.monthlyQuantityTarget === null ? null : Number(store.monthlyQuantityTarget),
      dashboardPeople: await this.dashboardPeople(store),
      missing: await this.missing(wid, store),
      seenGateways: [...new Map(gateways.rows.map((r) => {
        const name = normalize(r.name) || 'نامشخص';
        return [matching(name), name];
      })).values()].sort((a, b) => a.localeCompare(b, 'fa')),
    };
  }

  @Patch('stores/:sid/settings')
  async update(@Param('wid') wid: string, @Param('sid') sid: string, @CurrentUser() user: User, @Body() body: unknown) {
    const store = await this.owned(wid, sid, user);
    const { monthlyQuantityTarget, ...next } = parse(settings, body);
    const groups = next.paymentGroups ?? store.paymentGroups;
    // The dashboard uses '*' for its temporary all-gateways choice; accept it
    // here too, while storing the database's null representation.
    const requestedDefault = next.defaultChannel === '*' ? null : next.defaultChannel;
    if (requestedDefault !== undefined && requestedDefault !== null && requestedDefault !== ''
      && !groups.some((group) => matching(group.name) === matching(requestedDefault))) {
      throw new BadRequestException('دستهٔ پیش‌فرض در تنظیمات همین فروشگاه وجود ندارد');
    }
    if (next.paymentGroups) {
      const people = await this.workspacePeople(store.workspaceId);
      const ids = new Set(people.flatMap((person) => [person.userId, person.personId].filter((id): id is string => !!id)));
      if (next.paymentGroups.some((group) => group.shares?.some((share) => !ids.has(sharePersonKey(share))))) {
        throw new BadRequestException('سهم باید برای مالک، عضو یا شخص معرفی‌شدهٔ همین workspace باشد');
      }
      if (next.paymentGroups.some((group) => {
        const keys = (group.shares ?? []).map((share) => {
          const person = people.find((candidate) => share.personId
            ? candidate.personId === share.personId : candidate.userId === share.userId);
          return person ? categorySharePersonKey(person) : sharePersonKey(share);
        });
        return new Set(keys).size !== keys.length;
      })) {
        throw new BadRequestException('هر شخص فقط یک بار در دسته باشد');
      }
    }
    const defaultChannel = requestedDefault !== undefined ? requestedDefault
      : next.paymentGroups ? this.defaultChannelAfterRename(store.defaultChannel, store.paymentGroups, next.paymentGroups)
        : store.defaultChannel;
    await this.db.update(stores).set({
      ...next,
      defaultChannel,
      ...(monthlyQuantityTarget !== undefined ? {
        monthlyQuantityTarget: monthlyQuantityTarget === null ? null : String(monthlyQuantityTarget),
      } : {}),
    }).where(eq(stores.id, store.id));
    if (next.paymentGroups) await renameChannels(this.db, store, next.paymentGroups);
    return { ok: true };
  }

  /** The owner chooses the dashboard parts for the owner or one member of this store's workspace. */
  @Put('stores/:sid/dashboard/:uid')
  async updateDashboardPreference(
    @Param('wid') wid: string, @Param('sid') sid: string, @Param('uid') uid: string,
    @CurrentUser() user: User, @Body() body: unknown,
  ) {
    const store = await this.owned(wid, sid, user);
    const target = parse(uuid, uid);
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, store.workspaceId));
    if (workspace!.ownerId !== target) {
      const [member] = await this.db.select({ userId: members.userId }).from(members).where(and(
        eq(members.workspaceId, store.workspaceId), eq(members.userId, target),
      ));
      if (!member) throw new NotFoundException('پیدا نشد');
    }
    const input = parse(dashboardSelection, body);
    await this.db.insert(dashboardPreferences).values({
      workspaceId: store.workspaceId, storeId: store.id, userId: target, widgets: input.widgets,
    }).onConflictDoUpdate({
      target: [dashboardPreferences.workspaceId, dashboardPreferences.storeId, dashboardPreferences.userId],
      set: { widgets: input.widgets },
    });
    return { ok: true };
  }

  private async workspacePeople(workspaceId: string): Promise<CategorySharePerson[]> {
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
    const [owner] = await this.db.select().from(users).where(eq(users.id, workspace!.ownerId));
    const [rows, defined] = await Promise.all([
      this.db.select({ member: members, user: users }).from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(eq(members.workspaceId, workspaceId)).orderBy(members.createdAt),
      this.db.select().from(workspacePeople).where(eq(workspacePeople.workspaceId, workspaceId))
        .orderBy(workspacePeople.createdAt),
    ]);
    const actual: CategorySharePerson[] = [
      { userId: owner!.id, name: owner!.name, role: 'owner' },
      ...rows.map(({ user }) => ({ userId: user.id, name: user.name, role: 'member' as const })),
    ];
    const actualByUser = new Map(actual.map((person) => [person.userId!, person]));
    const linked = new Map(defined.filter((person) => person.userId && actualByUser.has(person.userId))
      .map((person) => [person.userId!, person]));
    const result: CategorySharePerson[] = actual.map((person) => {
      const named = linked.get(person.userId!);
      return named ? { ...person, personId: named.id, name: named.name, status: 'joined' } : person;
    });
    // A predefined row is not another member until its invite is accepted.  If
    // its account has since left, keep it as a named person rather than silently
    // turning it back into a user-based grant.
    for (const person of defined) {
      if (person.userId && actualByUser.has(person.userId)) continue;
      result.push({ personId: person.id, name: person.name, role: 'invitee', status: 'pending' });
    }
    return result;
  }

  private async dashboardPeople(store: typeof stores.$inferSelect) {
    const [people, preferences] = await Promise.all([
      this.workspacePeople(store.workspaceId),
      this.db.select().from(dashboardPreferences).where(and(
        eq(dashboardPreferences.workspaceId, store.workspaceId), eq(dashboardPreferences.storeId, store.id),
      )),
    ]);
    const widgetsFor = (userId: string) => selectedDashboardWidgets(
      preferences.find((row) => row.userId === userId),
    );
    // Dashboard layouts belong to real accounts only; a pending person can be
    // allocated a share without receiving a dashboard or workspace login.
    return people.filter((person) => person.userId && (person.role === 'owner' || person.role === 'member'))
      .map((person) => ({
        userId: person.userId!, name: person.name, role: person.role === 'owner' ? 'owner' as const : 'member' as const,
        widgets: widgetsFor(person.userId!),
      }));
  }

  /** Calculate store-specific shares from the same profit figures used by the reports. */
  private async categoryShares(
    wid: string, list: ReportStore[], query: ReportQuery, clock: Date, unit: 'IRT' | 'IRR' | undefined,
    selectedGroup: string | null, profitData?: Awaited<ReturnType<ProfitService['profit']>>,
  ) {
    const configured = list.filter((store) => store.paymentGroups?.some((group) => group.shares?.length));
    if (!configured.length) return [];
    const people = await this.workspacePeople(wid);
    const stores = await Promise.all(configured.map(async (store) => {
      // A single-store profit response already has exactly the figures needed.
      const found = profitData && list.length === 1 && list[0]!.id === store.id
        ? profitData
        : await this.profits.profit([store], query, clock, unit);
      return { ...store, groups: found.groups, currency: found.shownCurrency };
    }));
    try {
      return categoryShareRows(stores, people, selectedGroup);
    } catch (error) {
      if (error instanceof CategoryShareConfigurationError) throw new BadRequestException(error.message);
      throw error;
    }
  }

  /** What is still unsaid that the figures lean on: purchase prices of what sold lately, and where the cash begins. */
  private async missing(wid: string, store: typeof stores.$inferSelect) {
    const { rows } = await this.db.$client.query<{ uncosted: string }>(
      `select count(*) as uncosted from (
        select distinct i.product_id, i.variation_id, case when i.product_id = 0 then i.name end
        from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
        where o.store_id = $1 and not o.deleted and o.status = any($2) and o.created_at >= now() - interval '90 days'
          and i.unit_cost is null) x`, [store.id, store.saleStatuses],
    );
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, wid));
    return { uncosted: Number(rows[0]!.uncosted), cash: !!workspace!.cashSince };
  }

  /** Keep a store's opening group with it when its group is renamed; removing it returns to all gateways. */
  private defaultChannelAfterRename(
    current: string | null, before: { name: string; gateways: string[] }[], after: { name: string; gateways: string[] }[],
  ): string | null {
    if (current === null || current === '') return current;
    if (current === '*') return null;
    const key = matching(current);
    const kept = after.find((group) => matching(group.name) === key);
    if (kept) return kept.name;
    const old = before.find((group) => matching(group.name) === key);
    if (!old) return null;
    const renamed = after.find((group) => !before.some((candidate) => matching(candidate.name) === matching(group.name))
      && group.gateways.some((gateway) => old.gateways.includes(gateway)));
    return renamed?.name ?? null;
  }

  /** A member only gets an opening group they are actually allowed to choose. */
  private defaultChannelFor(store: ChannelStore & { defaultChannel: string | null }, sections: readonly string[]): string {
    const value = store.defaultChannel ?? '*';
    const allowed = this.channels([store], sections);
    if (value === '*' || !allowed.length) return '*';
    if (value === '' || allowed.some((name) => matching(name) === matching(value))) return value;
    return '*';
  }

  /**
   * The owner's gateway groups a member may narrow the dashboard by: theirs to see with the breakdown section,
   * or when the owner has put the groups on the dashboard. Groups of the same name are one across stores.
   */
  private channels(list: ChannelStore[], sections: readonly string[]) {
    const open = sections.includes('breakdown') ? list : list.filter((s) => s.groupsOnDashboard);
    return [...new Map(open.flatMap((s) => s.paymentGroups).map((g) => [matching(g.name), g.name])).values()];
  }

  private async narrow(list: Grouped[], channel: string | undefined): Promise<ReportStore[]> {
    if (channel === undefined) return list;
    return Promise.all(list.map(async (store) => {
      const { rows } = await this.db.$client.query<{ method: string }>(
        'select distinct payment_method as method from orders where store_id = $1', [store.id],
      );
      const groupOf = gatewayGroups(store);
      const only = rows.map((r) => r.method).filter((m) => matching(groupOf(m) ?? '') === matching(channel));
      return { ...store, only };
    }));
  }

  /** The stores a report covers, after checking the user's section and store access. */
  private async scope(wid: string, sid: string, user: User, section?: Section) {
    const workspaceId = parse(uuid, wid);
    const viewer = await this.access.rights(workspaceId, user.id);
    if (section && !viewer.sections.includes(section)) throw new ForbiddenException('به این بخش دسترسی ندارید');
    const visible = await this.access.visibleStores(workspaceId, user.id);
    const ids = visible.map((s) => s.id).filter((id) => sid === 'all' || id === sid);
    if (!ids.length) throw new NotFoundException('پیدا نشد');
    const list = await this.db.select().from(stores).where(inArray(stores.id, ids)).orderBy(stores.createdAt);
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
    return { list, unit: workspace!.displayUnit, viewer };
  }

  private async owned(wid: string, sid: string, user: User) {
    await this.access.requireOwner(parse(uuid, wid), user.id);
    const [store] = await this.db.select().from(stores)
      .where(and(eq(stores.workspaceId, wid), eq(stores.id, parse(uuid, sid))));
    if (!store) throw new NotFoundException('پیدا نشد');
    return store;
  }
}
