/**
 * Removes every money figure from a report, for members who may only see counts.
 * The fields are built up from the allowed ones, so a new money field stays hidden by default.
 */
import type { BreakdownService } from './breakdown.service.js';
import type { Metrics, ReportService } from './report.service.js';
import type { TimeService } from './time.service.js';

type Result<T extends (...args: never[]) => Promise<unknown>> = Awaited<ReturnType<T>>;

const counts = (m: Metrics) => ({ orders: m.orders, items: m.items });
const point = (p: Metrics & { day: string; hour?: number }) => ({ day: p.day, hour: p.hour, ...counts(p) });

export function redactReport(r: Result<ReportService['report']>) {
  return {
    ...r,
    totals: counts(r.totals),
    previousTotals: counts(r.previousTotals),
    series: r.series.map(point),
    previousSeries: r.previousSeries.map(point),
    stores: r.stores.map((s) => ({ id: s.id, name: s.name, totals: counts(s.totals), previousTotals: counts(s.previousTotals) })),
  };
}

export function redactBreakdown(r: Result<BreakdownService['breakdown']>) {
  type Row = (typeof r.rows)[number];
  const row = (x: Row): { key: string; name: string; quantity: number; previousQuantity: number; items?: number; groups?: number[]; gateways?: { name: string; quantity: number }[][]; children?: unknown[] } => ({
    key: x.key, name: x.name, quantity: x.quantity, previousQuantity: x.previousQuantity, items: x.items, groups: x.groups,
    gateways: x.gateways?.map((g) => g.map(({ name, quantity }) => ({ name, quantity })).sort(byQuantity)),
    children: x.children && [...x.children].sort(byQuantity).map(row),
  });
  const byQuantity = (a: { quantity: number }, b: { quantity: number }) => b.quantity - a.quantity;
  const { unallocatedRefunds: _hidden, rows, ...rest } = r;
  // The order of the rows must not tell which one earned more.
  return { ...rest, rows: [...rows].sort(byQuantity).map(row) };
}

export function redactHeatmap(r: Result<TimeService['heatmap']>) {
  return { ...r, cells: r.cells.map((day) => day.map((c) => ({ orders: c.orders }))) };
}

export function redactOccasions(r: Result<TimeService['occasions']>) {
  const figures = (f: { orders: number; days: number }) => ({ orders: f.orders, days: f.days });
  return {
    ...r,
    occasions: r.occasions.map((o) => ({
      ...o,
      current: o.current && figures(o.current),
      lastYear: o.lastYear && { from: o.lastYear.from, to: o.lastYear.to, ...figures(o.lastYear) },
      before: o.before && figures(o.before),
    })),
  };
}
