import type { ReportService, ReportStore } from './report.service.js';

type Hoping = ReportStore & { monthlyTarget?: { amount: number; currency: string } | null };

/** This month's net sales of the stores that have a hope, against it; null when none has one. */
export async function monthGoal(reports: ReportService, list: Hoping[], unit: 'IRT' | 'IRR', clock = new Date()) {
  const hoping = list.filter((s) => s.monthlyTarget);
  if (!hoping.length) return null;
  const data = await reports.report(hoping, { preset: 'month', compare: 'previous' }, clock, unit);
  // A hope written in Toman or Rial is shown in whichever the reports use.
  const rials = (currency: string) => (currency === 'IRT' ? 10 : 1);
  const target = hoping.reduce((sum, { monthlyTarget: t }) => sum + (data.currency === 'IR'
    ? (['IRT', 'IRR'].includes(t!.currency) ? t!.amount * rials(t!.currency) / rials(data.shownCurrency) : 0)
    : t!.currency === data.currency ? t!.amount : 0), 0);
  if (!target) return null;
  return { data, target, achieved: data.totals.netSales };
}
