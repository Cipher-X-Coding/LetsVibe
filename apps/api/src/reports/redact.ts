/**
 * Removes every money figure from a report, for members who may only see counts.
 * The fields are built up from the allowed ones, so a new money field stays hidden by default.
 */
import type { BreakdownService, CatalogRef } from './breakdown.service.js';
import type { CustomerService } from './customers.service.js';
import type { OrderInsightService } from './orders.service.js';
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
  const row = (x: Row): { key: string; name: string; ref?: CatalogRef; quantity: number; previousQuantity: number; items?: number; groups?: number[]; gateways?: { name: string; quantity: number }[][]; children?: unknown[] } => ({
    key: x.key, name: x.name, ref: x.ref, quantity: x.quantity, previousQuantity: x.previousQuantity, items: x.items, groups: x.groups,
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

export function redactCustomers(r: Result<CustomerService['customers']>) {
  const side = ({ customers, orders }: { customers: number; orders: number }) => ({ customers, orders });
  const split = (s: (typeof r)['current']) => ({ new: side(s.new), returning: side(s.returning), unknown: { orders: s.unknown.orders } });
  const { total: _total, average: _average, median: _median, top: _top, ...ltv } = r.ltv;
  const { monetary: _monetaryAverage, ...average } = r.rfm.average;
  const { monetary: _monetaryDistribution, ...distribution } = r.rfm.distribution;
  return {
    ...r,
    current: split(r.current),
    previous: split(r.previous),
    trend: r.trend.map(({ month, newCustomers, returningCustomers }) => ({ month, newCustomers, returningCustomers })),
    groups: r.groups.map(({ sales: _sales, salesPerCustomer: _each, ...g }) => g),
    segments: r.segments.map(({ key, name, rule, customers, share, daysSince }) => ({ key, name, rule, customers, share, daysSince })),
    // A monetary score or an LTV-sorted list can reveal the hidden amounts by ordering.
    // Keep the response shape stable without exposing the value-sorted list.
    ltv: { ...ltv, top: [] },
    rfm: { ...r.rfm, average, distribution, bands: [] },
  };
}

export function redactGateways(r: Result<OrderInsightService['gateways']>) {
  const row = ({ lost: _hidden, ...rest }: (typeof r)['total']) => rest;
  return { ...r, total: row(r.total), rows: r.rows.map(row) };
}
