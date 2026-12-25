import { gatewayGroups, matching, normalize } from './breakdown.service.js';
import type { ReportService, ReportStore } from './report.service.js';

export type GoalMetric = 'amount' | 'quantity';

export interface MonthGoalItem {
  /** Stable across reloads: the whole store, or one gateway group and one metric. */
  key: string;
  name: string;
  metric: GoalMetric;
  target: number;
  achieved: number;
  percent: number;
  currency?: string;
  /** Names of the stores whose targets were added together. */
  stores: string[];
}

type ReportData = Awaited<ReturnType<ReportService['report']>>;
interface Entry {
  store: ReportStore;
  amount?: number;
  currency?: string;
  quantity?: number;
}
interface Bucket {
  key: string;
  name: string;
  metric: GoalMetric;
  entries: Entry[];
}

const rials = (currency: string) => (currency === 'IRT' ? 10 : 1);

/** Bring a goal written in Toman/Rial into the currency of the report that measured it. */
function inReportCurrency(amount: number, currency: string, data: ReportData) {
  if (currency === data.currency) return amount;
  if (data.currency === 'IR' && ['IRT', 'IRR'].includes(currency)) {
    return amount * rials(currency) / rials(data.shownCurrency);
  }
  // Different non-Iranian currencies cannot be added honestly. The existing
  // monthly goal has the same rule; do not invent an exchange rate.
  return 0;
}

/**
 * This Persian month's goals against the sales of the stores that set them.
 *
 * There can be a whole-store money goal, a whole-store piece goal, and a goal
 * for each payment-gateway group. A piece goal uses `totals.items`: three
 * pieces in one order count as three, not as one order. Refunds are subtracted
 * on their own date just as they are in the dashboard's item metric.
 *
 * The old `target`/`achieved` fields remain for the whole-store money goal;
 * `goals` is the complete list used by the dashboard.
 */
export async function monthGoal(reports: ReportService, list: ReportStore[], unit: 'IRT' | 'IRR', clock = new Date()) {
  const buckets = new Map<string, Bucket>();
  const add = (key: string, name: string, metric: GoalMetric, entry: Entry) => {
    const found = buckets.get(key);
    if (found) found.entries.push(entry);
    else buckets.set(key, { key, name, metric, entries: [entry] });
  };

  const methodCache = new Map<string, Promise<string[]>>();
  const methodsFor = (store: ReportStore) => {
    if (!methodCache.has(store.id)) methodCache.set(store.id, reports.paymentMethods(store.id));
    return methodCache.get(store.id)!;
  };

  for (const store of list) {
    if (store.monthlyTarget && Number(store.monthlyTarget.amount) > 0) {
      add('store:amount', 'فروش خالص کالا', 'amount', {
        store, amount: Number(store.monthlyTarget.amount), currency: store.monthlyTarget.currency,
      });
    }
    const wholeQuantity = Number(store.monthlyQuantityTarget ?? 0);
    if (wholeQuantity > 0) {
      add('store:quantity', 'تعداد کالای فروخته‌شده', 'quantity', { store, quantity: wholeQuantity });
    }

    for (const group of store.paymentGroups ?? []) {
      const target = group.target;
      const amount = Number(target?.amount ?? 0);
      const quantity = Number(target?.quantity ?? 0);
      if (!(amount > 0) && !(quantity > 0)) continue;
      // Match the actual gateway text in orders, not just the spelling typed
      // in settings (Arabic/Persian characters and half-spaces can differ).
      const methods = await methodsFor(store);
      const groupOf = gatewayGroups({ ...store, paymentGroups: [group] });
      const only = methods.filter((method) => matching(groupOf(method) ?? '') === matching(group.name));
      const scoped = { ...store, only: store.only ? only.filter((m) => store.only!.includes(m)) : only };
      const key = matching(normalize(group.name));
      if (amount > 0) {
        add(`group:${key}:amount`, group.name, 'amount', {
          store: scoped, amount, currency: target!.currency ?? store.displayUnit ?? store.currency,
        });
      }
      if (quantity > 0) add(`group:${key}:quantity`, group.name, 'quantity', { store: scoped, quantity });
    }
  }
  if (!buckets.size) return null;

  // Amount and quantity goals for the same scope need the same report. Cache
  // that report so a store with several groups does not repeat all SQL work.
  const cache = new Map<string, Promise<ReportData>>();
  const reportFor = (entries: Entry[]) => {
    const key = JSON.stringify(entries.map((e) => [e.store.id, [...(e.store.only ?? [])].sort()]));
    if (!cache.has(key)) {
      cache.set(key, reports.report(entries.map((e) => e.store), { preset: 'month', compare: 'previous' }, clock, unit));
    }
    return cache.get(key)!;
  };

  const goals: MonthGoalItem[] = [];
  let first: ReportData | undefined;
  for (const bucket of buckets.values()) {
    const data = await reportFor(bucket.entries);
    first ??= data;
    const achieved = bucket.metric === 'amount' ? data.totals.netSales : data.totals.items;
    const target = bucket.entries.reduce((sum, entry) => {
      if (bucket.metric === 'quantity') return sum + Number(entry.quantity ?? 0);
      return sum + inReportCurrency(Number(entry.amount ?? 0), entry.currency ?? entry.store.currency, data);
    }, 0);
    if (!(target > 0)) continue;
    goals.push({
      key: bucket.key,
      name: bucket.name,
      metric: bucket.metric,
      target: Math.round(target * 10_000) / 10_000,
      achieved,
      percent: Math.max(0, Math.round((achieved / target) * 1000) / 10),
      ...(bucket.metric === 'amount' ? { currency: data.shownCurrency } : {}),
      stores: [...new Set(bucket.entries.flatMap((e) => e.store.name ? [e.store.name] : []))],
    });
  }
  if (!goals.length || !first) return null;
  const primary = goals.find((g) => g.key === 'store:amount');
  return { data: first, target: primary?.target, achieved: primary?.achieved, goals };
}
