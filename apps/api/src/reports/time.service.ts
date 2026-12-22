import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { occasions } from '../db/schema.js';
import { dayNumber, isoDay, weekday, yearBefore } from './jalali.js';
import { OCCASIONS, occurrences } from './occasions.js';
import type { Moment, Range } from './periods.js';
import { metrics, ReportService, ZERO, type ReportQuery, type ReportStore } from './report.service.js';

interface Dates { from: number; to: number }

@Injectable()
export class TimeService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(ReportService) private readonly reports: ReportService) {}

  /** Orders and product sales by weekday and hour of the sale, in each store's own time. */
  async heatmap(list: ReportStore[], query: ReportQuery, clock = new Date(), unitOfAll?: 'IRT' | 'IRR') {
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ orders: 0, sales: 0 })));
    for (const s of scope.stores) {
      for (const row of await this.reports.sums(s.store, s.tz, s.range, scope.currency)) {
        const cell = cells[weekday(row.day)]![row.hour]!;
        cell.orders += row.sums.orders ?? 0;
        cell.sales += row.sums.sales ?? 0;
      }
    }
    for (const row of cells) for (const cell of row) cell.sales = Math.round((cell.sales / scope.factor) * 100) / 100;
    const { range } = scope.stores[0]!;
    return {
      currency: scope.currency, shownCurrency: scope.shown, currencies: scope.currencies,
      period: { from: isoDay(range.from.day), to: isoDay(range.to.second > 0 ? range.to.day : range.to.day - 1) },
      /** Saturday first. */
      cells,
    };
  }

  /**
   * The latest occurrence of every occasion, next to the same one a year earlier and to the
   * ordinary days just before it. A running occasion is compared over the days elapsed so far.
   */
  async occasions(
    workspaceId: string, list: ReportStore[], currencyChoice: string | undefined, clock = new Date(), unitOfAll?: 'IRT' | 'IRR',
  ) {
    const query: ReportQuery = { preset: 'today', compare: 'previous', currency: currencyChoice };
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const now = scope.stores[0]!.now;
    const saved = await this.db.select().from(occasions).where(eq(occasions.workspaceId, workspaceId));

    const wanted: { id?: string; key: string; year?: number; name: string; lunar: boolean; corrected: boolean; current: Dates; last?: Dates }[] = [];
    for (const occasion of OCCASIONS) {
      // A correction may move an occurrence by a few days, so look slightly ahead.
      const dated = occurrences(occasion, now.day + 5).map((o) => {
        const fix = saved.find((s) => s.key === occasion.key && s.year === o.year);
        return fix ? { ...o, from: dayNumber(fix.from), to: dayNumber(fix.to), corrected: true } : { ...o, corrected: false };
      });
      const index = dated.findIndex((o) => o.from <= now.day);
      if (index < 0) continue;
      const { from, to, year, corrected } = dated[index]!;
      wanted.push({
        key: occasion.key, year, name: occasion.name, lunar: !!occasion.lunar, corrected,
        current: { from, to }, last: dated[index + 1],
      });
    }
    for (const custom of saved.filter((s) => !s.key)) {
      const current = { from: dayNumber(custom.from), to: dayNumber(custom.to) };
      const from = yearBefore(current.from);
      wanted.push({
        id: custom.id, key: 'custom', name: custom.name, lunar: false, corrected: false,
        current, last: { from, to: from + (current.to - current.from) },
      });
    }

    const rows = await Promise.all(wanted.map(async ({ current, last, ...o }) => {
      const running = current.to >= now.day;
      const started = current.from <= now.day;
      const days = current.to - current.from + 1;
      const elapsed = started ? Math.min(days, now.day - current.from + 1) : 0;
      // The same number of days, stopping at the same time of day while running.
      const slice = (from: number, length: number): Range => {
        const at = (day: number, second = 0): Moment => ({ day, second });
        return running ? { from: at(from), to: at(from + length - 1, now.second) } : { from: at(from), to: at(from + length) };
      };
      const figures = async (range: Range, length: number) => {
        const sums = { ...ZERO };
        for (const s of scope.stores) {
          for (const row of await this.reports.sums(s.store, s.tz, range, scope.currency)) {
            for (const [name, value] of Object.entries(row.sums)) sums[name as keyof typeof sums] += value;
          }
        }
        const m = metrics(sums, scope.factor);
        return { netSales: m.netSales, orders: m.orders, days: length, daily: Math.round((m.netSales / length) * 100) / 100 };
      };
      const lastDays = last ? Math.min(running ? elapsed : last.to - last.from + 1, last.to - last.from + 1) : 0;
      return {
        ...o, from: isoDay(current.from), to: isoDay(current.to), days, elapsed, running: running && started,
        current: started ? await figures(slice(current.from, elapsed), elapsed) : null,
        lastYear: last && started
          ? { from: isoDay(last.from), to: isoDay(last.to), ...await figures(slice(last.from, lastDays), lastDays) } : null,
        before: started ? await figures(slice(current.from - elapsed, elapsed), elapsed) : null,
      };
    }));
    return {
      currency: scope.currency, shownCurrency: scope.shown, currencies: scope.currencies,
      occasions: rows.sort((a, b) => b.from.localeCompare(a.from)),
    };
  }
}
