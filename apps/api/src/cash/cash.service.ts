import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { cheques, expenses, type GatewayTerms } from '../db/schema.js';
import { matching, normalize } from '../reports/breakdown.service.js';
import { dayNumber, findMonth, isoDay, monthLength, monthStart, nextMonth, previousMonth, toJalali } from '../reports/jalali.js';
import { ProfitService } from '../reports/profit.service.js';
import type { ReportStore } from '../reports/report.service.js';
import { units } from '../search/search.service.js';

/** A sale can reach the account this long after it, at the most. */
const LONGEST_SETTLEMENT = 400;
/** Months shown ahead, more when settlements reach further. */
const AHEAD = 3;

export type Period = 'month' | 'last' | 'all';
type Entry = typeof expenses.$inferSelect;
type Cheque = typeof cheques.$inferSelect;
type Worth = (amount: string | number, currency: string) => number;

interface Payment { day: number; amount: number; id: string; title: string; kind: 'expense' | 'purchase' }

/** The days a written-down payment falls on, from the first to `to`. */
export function occurrences(entry: { date: string; monthly: boolean; until: string | null }, to: number): number[] {
  const first = dayNumber(entry.date);
  if (!entry.monthly) return first <= to ? [first] : [];
  const last = Math.min(to, entry.until ? dayNumber(entry.until) : to);
  const { day } = toJalali(first);
  const found: number[] = [];
  for (let month = monthStart(first); month <= last; month = nextMonth(month)) {
    const on = month + Math.min(day, monthLength(month)) - 1;
    if (on >= first && on <= last) found.push(on);
  }
  return found;
}

/** When the parts of a sale reach the account: at once, or on the stated days of later Jalali months. */
export function payouts(sold: number, amount: number, stages: GatewayTerms['stages']): [number, number][] {
  if (!stages?.length) return [[sold, amount]];
  const { year, month } = toJalali(sold);
  return stages.map((s) => {
    const start = findMonth(year, month + s.months);
    return [Math.max(sold, start + Math.min(s.day, monthLength(start)) - 1), amount * s.share / 100];
  });
}

/**
 * The cash of the business, counted from a chosen day and from nothing: what gateways have handed over
 * and cheques have brought in, less what was paid out. What is still to come and still to be paid are told
 * apart. Gateways are taken to pay on time, as the owner described them; a cheque counts only once a person
 * has said it cleared.
 */
@Injectable()
export class CashService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(ProfitService) private readonly profits: ProfitService) {}

  /** The one unit everything is told in. */
  unit(stores: ReportStore[], unitOfAll: 'IRT' | 'IRR') {
    const shown = [...new Set(stores.map((s) => units(s, stores.length > 1 ? unitOfAll : undefined).shown))];
    if (shown.length > 1) throw new BadRequestException('ارز فروشگاه‌ها یکی نیست و نمی‌شود پولشان را جمع زد');
    return shown[0] ?? unitOfAll;
  }

  async report(workspaceId: string, stores: ReportStore[], since: string, period: Period, unitOfAll: 'IRT' | 'IRR', clock = new Date()) {
    const currency = this.unit(stores, unitOfAll);
    const zone = stores[0]?.timezone.includes('/') ? stores[0].timezone : 'Asia/Tehran';
    const today = dayNumber(clock.toLocaleDateString('en-CA', { timeZone: zone }));
    const start = dayNumber(since);
    const round = (v: number) => Math.round(v * 100) / 100;

    const gateways = new Map<string, { name: string; received: number; pending: number; kept: number; next: Map<number, number>; settles: boolean }>();
    const incoming: [number, number][] = [];
    for (const store of stores) {
      const { rate } = units(store, stores.length > 1 ? unitOfAll : undefined);
      const terms = new Map((store.gatewayFees ?? []).map((f) => [matching(f.gateway), f as GatewayTerms]));
      const tz = store.timezone.includes('/') ? store.timezone : 'Asia/Tehran';
      const sales = sql.join(store.saleStatuses.filter((s) => s !== 'refunded').map((s) => sql`${s}`), sql`, `);
      const { rows } = await this.db.execute<{ day: string; method: string; amount: string }>(sql`
        select to_char(coalesce(o.paid_at, o.created_at) at time zone ${tz}, 'YYYY-MM-DD') as day, o.payment_method as method,
          sum(greatest(0, o.total - coalesce((select sum(r.total) from refunds r where r.store_id = o.store_id and r.order_id = o.order_id), 0)) * ${rate}) as amount
        from orders o
        where o.store_id = ${store.id} and not o.deleted and o.status in (${sales})
          and coalesce(o.paid_at, o.created_at) >= ${isoDay(start - LONGEST_SETTLEMENT)}
        group by 1, 2`);
      for (const row of rows) {
        const name = normalize(row.method) || 'نامشخص';
        const key = matching(name);
        const own = terms.get(key);
        const found = gateways.get(key) ?? { name, received: 0, pending: 0, kept: 0, next: new Map<number, number>(), settles: false };
        gateways.set(key, found);
        if (own?.stages?.length) found.settles = true;
        const paid = Number(row.amount);
        const share = ((own?.percent ?? 0) + (own?.tax ?? 0)) / 100;
        for (const [day, part] of payouts(dayNumber(row.day), paid * (1 - share), own?.stages)) {
          if (day < start) continue;
          found.kept += part * share / (1 - share || 1);
          if (day <= today) found.received += part;
          else {
            found.pending += part;
            found.next.set(day, (found.next.get(day) ?? 0) + part);
            incoming.push([day, part]);
          }
        }
      }
    }

    const entries = await this.db.select().from(expenses).where(eq(expenses.workspaceId, workspaceId)).orderBy(expenses.date, expenses.createdAt);
    const rial: Record<string, number> = { IRT: 10, IRR: 1 };
    const worth: Worth = (amount, from) => (from === currency ? Number(amount) : Number(amount) * (rial[from] ?? 0) / (rial[currency] ?? 1));
    // The horizon: a few months, or as far as money is still owed.
    let end = monthStart(today);
    for (let i = 0; i <= AHEAD; i++) end = nextMonth(end);
    for (const [day] of incoming) while (day >= end) end = nextMonth(end);
    const written = await this.db.select().from(cheques).where(eq(cheques.workspaceId, workspaceId)).orderBy(cheques.due, cheques.createdAt);
    // A cheque still waiting moves money on its due date, or any day now when that has passed.
    const waiting = written.filter((c) => c.status === 'pending')
      .map((c) => ({ day: Math.max(today, dayNumber(c.due)), amount: worth(c.amount, c.currency), cheque: c }));
    for (const { day } of waiting) while (day >= end) end = nextMonth(end);
    const cleared = written.filter((c) => c.status === 'cleared' && dayNumber(c.statusOn!) >= start);
    const paidOut: Payment[] = entries.flatMap((entry) => occurrences(entry, end - 1).filter((day) => day >= start)
      .map((day) => ({ day, amount: worth(entry.amount, entry.currency), id: entry.id, title: entry.title, kind: entry.kind })));
    // Single payments planned beyond the horizon are still to be listed.
    for (const entry of entries) {
      if (!entry.monthly && dayNumber(entry.date) >= end) paidOut.push({ day: dayNumber(entry.date), amount: worth(entry.amount, entry.currency), id: entry.id, title: entry.title, kind: entry.kind });
    }

    const total = <T>(list: T[], of: (v: T) => number) => list.reduce((n, v) => n + of(v), 0);
    const received = total([...gateways.values()], (g) => g.received);
    const spent = [
      ...paidOut.filter((p) => p.day <= today),
      ...cleared.filter((c) => c.direction === 'out').map((c) => ({ amount: worth(c.amount, c.currency), kind: c.kind })),
    ];
    const due: Payment[] = [
      ...paidOut.filter((p) => p.day > today),
      ...waiting.filter((w) => w.cheque.direction === 'out')
        .map((w) => ({ day: w.day, amount: w.amount, id: w.cheque.id, title: `چک به ${w.cheque.party}`, kind: w.cheque.kind! })),
    ].sort((a, b) => a.day - b.day);
    for (const w of waiting) if (w.cheque.direction === 'in') incoming.push([w.day, w.amount]);
    const collected = total(cleared.filter((c) => c.direction === 'in'), (c) => worth(c.amount, c.currency));
    const cash = received + collected - total(spent, (p) => p.amount);

    const months: { from: string; incoming: number; outgoing: number; balance: number }[] = [];
    let balance = cash;
    for (let month = monthStart(today); month < end; month = nextMonth(month)) {
      const within = (day: number) => day >= month && day < nextMonth(month);
      const into = total(incoming.filter(([day]) => within(day)), ([, v]) => v);
      const out = total(due.filter((p) => within(p.day)), (p) => p.amount);
      balance += into - out;
      months.push({ from: isoDay(month), incoming: round(into), outgoing: round(out), balance: round(balance) });
    }

    return {
      since, currency, today: isoDay(today),
      cash: round(cash), received: round(received), collected: round(collected),
      spent: {
        expenses: round(total(spent.filter((p) => p.kind === 'expense'), (p) => p.amount)),
        purchases: round(total(spent.filter((p) => p.kind === 'purchase'), (p) => p.amount)),
      },
      pending: round(total([...gateways.values()], (g) => g.pending)),
      waiting: {
        in: round(total(waiting.filter((w) => w.cheque.direction === 'in'), (w) => w.amount)),
        out: round(total(waiting.filter((w) => w.cheque.direction === 'out'), (w) => w.amount)),
        /** Past their day with nothing said about them. */
        overdue: waiting.filter((w) => dayNumber(w.cheque.due) < today).length,
      },
      cheques: written.map((c) => ({
        id: c.id, direction: c.direction, party: c.party, number: c.number, issued: c.issued, due: c.due, kind: c.kind,
        amount: round(worth(c.amount, c.currency)), cost: c.cost === null ? null : round(worth(c.cost, c.currency)),
        status: c.status, statusOn: c.statusOn, spentTo: c.spentTo, spentKind: c.spentKind,
      })),
      months,
      gateways: [...gateways.values()].filter((g) => g.received || g.pending).map((g) => {
        const next = [...g.next].sort((a, b) => a[0] - b[0])[0];
        return {
          name: g.name, settles: g.settles, received: round(g.received), pending: round(g.pending), kept: round(g.kept),
          next: next ? { date: isoDay(next[0]), amount: round(next[1]) } : null,
        };
      }).sort((a, b) => b.pending - a.pending || b.received - a.received),
      upcoming: due.map((p) => ({ id: p.id, date: isoDay(p.day), title: p.title, kind: p.kind, amount: round(p.amount) })),
      entries: entries.map((e) => ({
        id: e.id, title: e.title, kind: e.kind, monthly: e.monthly, date: e.date, until: e.until, amount: round(worth(e.amount, e.currency)),
      })).reverse(),
      profit: await this.net(stores, entries, written, worth, start, today, period, unitOfAll, clock),
    };
  }

  /**
   * What is left of a period's sales after everything: the gross profit of the profit report (cost of the
   * goods and the gateways' share taken off), with the shipping and fees customers paid and the sales paid by
   * cheque outside the site, less the expenses. A sale by cheque belongs to the day the cheque was taken, an
   * expense by cheque to its due date; one that bounced is left out.
   */
  private async net(stores: ReportStore[], entries: Entry[], written: Cheque[], worth: Worth, start: number, today: number,
    period: Period, unitOfAll: 'IRT' | 'IRR', clock: Date) {
    const thisMonth = monthStart(today);
    const from = Math.max(start, period === 'month' ? thisMonth : period === 'last' ? previousMonth(thisMonth) : start);
    const to = period === 'last' ? thisMonth - 1 : today;
    if (from > to || !stores.length) return { period, from: null, to: null };
    const query = { preset: 'custom' as const, from: isoDay(from), to: isoDay(to), compare: 'previous' as const };
    const { current } = await this.profits.profit(stores, query, clock, unitOfAll);
    let charged = 0;
    for (const store of stores) {
      const { rate } = units(store, stores.length > 1 ? unitOfAll : undefined);
      const tz = store.timezone.includes('/') ? store.timezone : 'Asia/Tehran';
      const sales = sql.join(store.saleStatuses.filter((s) => s !== 'refunded').map((s) => sql`${s}`), sql`, `);
      const { rows } = await this.db.execute<{ amount: string }>(sql`
        select coalesce(sum(greatest(0, o.shipping_total + o.fee_total
          - coalesce((select sum(r.shipping) from refunds r where r.store_id = o.store_id and r.order_id = o.order_id), 0)) * ${rate}), 0) as amount
        from orders o
        where o.store_id = ${store.id} and not o.deleted and o.status in (${sales})
          and (coalesce(o.paid_at, o.created_at) at time zone ${tz})::date between ${isoDay(from)}::date and ${isoDay(to)}::date`);
      charged += Number(rows[0]!.amount);
    }
    const within = (iso: string) => dayNumber(iso) >= from && dayNumber(iso) <= to;
    let spent = entries.filter((e) => e.kind === 'expense')
      .reduce((n, e) => n + worth(e.amount, e.currency) * occurrences(e, to).filter((day) => day >= from).length, 0);
    const outside = { sales: 0, cost: 0, unknown: 0 };
    for (const c of written) {
      if (c.status === 'bounced') continue;
      const amount = worth(c.amount, c.currency);
      if (c.direction === 'out') {
        if (c.kind === 'expense' && within(c.due)) spent += amount;
        continue;
      }
      if (c.status === 'spent' && c.spentKind === 'expense' && within(c.statusOn!)) spent += amount;
      if (!within(c.issued)) continue;
      if (c.cost === null) outside.unknown += amount;
      else {
        outside.sales += amount;
        outside.cost += worth(c.cost, c.currency);
      }
    }
    const round = (v: number) => Math.round(v * 100) / 100;
    return {
      period, from: isoDay(from), to: isoDay(to),
      sales: current.costedSales, cost: current.cost, fee: current.fee, returned: current.bareRefunds,
      charged: round(charged), expenses: round(spent),
      chequeSales: round(outside.sales), chequeCost: round(outside.cost), chequeUnknown: round(outside.unknown),
      net: round(current.profit + charged + outside.sales - outside.cost - spent),
      /** Sales with no known cost; they are in neither the sales above nor the profit. */
      unknownSales: current.unknownSales,
    };
  }
}
