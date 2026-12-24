import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { occurrences } from '../cash/cash.service.js';
import { DB, type Db } from '../db/db.js';
import { expenses } from '../db/schema.js';
import { AD_CHANNELS, channelOf, type OrderSource } from './channels.js';
import { dayNumber } from './jalali.js';
import { ProfitService } from './profit.service.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';

interface Line {
  name: string; orders: number; previousOrders: number; sales: number; previousSales: number;
  costedSales: number; profit: number; unknownSales: number;
}
const blank = (name: string): Line => ({ name, orders: 0, previousOrders: 0, sales: 0, previousSales: 0, costedSales: 0, profit: 0, unknownSales: 0 });
const round = (v: number) => Math.round(v * 100) / 100;

/**
 * Which way buyers came, what each way sold and earned, and — set against the advertising written down —
 * whether it paid. Money comes from the profit report, so the two always agree.
 */
@Injectable()
export class SourceService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ReportService) private readonly reports: ReportService,
    @Inject(ProfitService) private readonly profits: ProfitService,
  ) {}

  /** `ads` names the workspace whose advertising is counted; only the whole business can be set against it. */
  async sources(list: ReportStore[], query: ReportQuery, clock: Date, unit: 'IRT' | 'IRR', ads?: string) {
    const [money, scope] = [await this.profits.profit(list, query, clock, unit), await this.reports.scope(list, query, clock, unit)];
    const channels = new Map<string, Line & { campaigns: Map<string, Line> }>();
    const at = (source: OrderSource | null) => {
      const { key, name } = channelOf(source);
      const channel = channels.get(key) ?? channels.set(key, { ...blank(name), campaigns: new Map() }).get(key)!;
      const campaign = source?.campaign ?? '';
      const own = campaign ? channel.campaigns.get(campaign) ?? channel.campaigns.set(campaign, blank(campaign)).get(campaign)! : undefined;
      return own ? [channel, own] : [channel];
    };

    for (const s of scope.stores) {
      for (const [pick, field] of [['range', 'orders'], ['earlier', 'previousOrders']] as const) {
        const { sold } = this.reports.counted(s.store, s.tz, s[pick], scope.currency);
        const { rows } = await this.db.execute<{ source: OrderSource | null; orders: string }>(
          sql`select o.source, count(*) as orders from orders o where ${sold} group by 1`);
        for (const r of rows) for (const line of at(r.source)) line[field] += Number(r.orders);
      }
    }
    for (const r of money.sources.current) {
      for (const line of at(r.source)) {
        line.sales += r.sales;
        line.costedSales += r.costedSales;
        line.profit += r.profit;
        line.unknownSales += r.sales - r.costedSales;
      }
    }
    for (const r of money.sources.previous) for (const line of at(r.source)) line.previousSales += r.sales;

    const spent = ads ? await this.spent(ads, money.period, money.currency, money.shownCurrency) : null;
    // A channel that was paid for and sold nothing must still be seen.
    for (const [key, amount] of spent ?? []) {
      if (key && amount && !channels.has(key)) channels.set(key, { ...blank(AD_CHANNELS[key as keyof typeof AD_CHANNELS] ?? key), campaigns: new Map() });
    }
    const all = [...channels.values()].reduce((n, c) => n + c.orders, 0);
    const output = (line: Line) => ({
      ...line, sales: round(line.sales), previousSales: round(line.previousSales), costedSales: round(line.costedSales),
      profit: round(line.profit), unknownSales: round(line.unknownSales),
    });
    const rows = [...channels].map(([key, { campaigns, ...line }]) => ({
      key, ...output(line),
      share: all ? Math.round((line.orders / all) * 1000) / 10 : 0,
      ...(spent ? { ad: round(spent.get(key) ?? 0) } : {}),
      campaigns: [...campaigns.values()].map(output).sort((a, b) => b.sales - a.sales || b.orders - a.orders),
    })).filter((r) => r.orders || r.sales || r.previousOrders || r.ad)
      .sort((a, b) => b.sales - a.sales || b.orders - a.orders);
    return {
      currency: money.currency, shownCurrency: money.shownCurrency, period: money.period, comparedPeriod: money.comparedPeriod,
      orders: all,
      /** Orders whose way is known; none means the plugin has not sent it yet. */
      known: all - (channels.get('none')?.orders ?? 0),
      rows,
      ...(spent ? { unfiledAds: round(spent.get('') ?? 0) } : {}),
    };
  }

  /** Advertising written down within the period, by channel; '' is filed under none. */
  private async spent(workspaceId: string, period: { from: string; to: string }, currency: string, shown: string) {
    const rows = await this.db.select().from(expenses)
      .where(and(eq(expenses.workspaceId, workspaceId), eq(expenses.kind, 'expense'), eq(expenses.category, 'ads')));
    const [from, to] = [dayNumber(period.from), dayNumber(period.to)];
    const rials = (unit: string) => (unit === 'IRT' ? 10 : 1);
    const found = new Map<string, number>();
    for (const e of rows) {
      if (currency === 'IR' ? !['IRT', 'IRR'].includes(e.currency) : e.currency !== currency) continue;
      const each = currency === 'IR' ? Number(e.amount) * rials(e.currency) / rials(shown) : Number(e.amount);
      const times = occurrences(e, to).filter((day) => day >= from).length;
      if (times) found.set(e.source, (found.get(e.source) ?? 0) + each * times);
    }
    return found;
  }
}
