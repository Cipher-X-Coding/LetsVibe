import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { cheques, deposits, expenses, workspaces, type GatewayTerms } from '../db/schema.js';
import { gatewayGroups, feeAt, matching, normalize } from '../reports/breakdown.service.js';
import { dayNumber, findMonth, isoDay, monthLength, monthStart, nextMonth, previousMonth, toJalali } from '../reports/jalali.js';
import { balanceSheet, parties, reconcile } from './statements.js';
import { ProfitService } from '../reports/profit.service.js';
import type { ReportStore } from '../reports/report.service.js';
import { localDate, zone } from '../reports/timezone.js';
import { units } from '../search/search.service.js';
import { CATEGORIES, FLOWS, FLOWS_IN, type Category, type Flow, type Statement } from './categories.js';

/** A sale can reach the account this long after it, at the most. */
const LONGEST_SETTLEMENT = 400;
/** Months shown ahead, more when settlements reach further. */
const AHEAD = 3;

export type Period = 'month' | 'last' | 'all';
export type Entry = typeof expenses.$inferSelect;
export type Cheque = typeof cheques.$inferSelect;
export type Worth = (amount: string | number, currency: string) => number;

/** Money that moved, or is to move, on a day; always a positive amount, `flow` says which way. */
export interface Move { day: number; amount: number; flow: Flow; title: string; category?: Category; id?: string; gateway?: string; channel: string }
const round = (v: number) => Math.round(v * 100) / 100;
const total = <T>(list: T[], of: (v: T) => number) => list.reduce((n, v) => n + of(v), 0);
const sum = (list: Move[], ...flows: Flow[]) => round(total(list.filter((m) => flows.includes(m.flow)), (m) => m.amount));
const signed = (m: Move) => (FLOWS_IN.includes(m.flow) ? m.amount : -m.amount);
/** The gateway groups of the stores, by the key they are matched with. */
export const channelsOf = (stores: ReportStore[]) =>
  new Map(stores.flatMap((s) => s.paymentGroups ?? []).map((g) => [matching(g.name), g.name]));
/** The group key of a store's payment method; '' is in none. */
const channelBy = (store: ReportStore) => { const groupOf = gatewayGroups(store); return (method: string) => matching(groupOf(method) ?? ''); };
const zoneOf = (store?: ReportStore) => zone(store?.timezone ?? 'UTC');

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

  /** Everything written down and sold, turned into money that has moved and money that is to move. */
  private async gather(workspaceId: string, stores: ReportStore[], since: string, unitOfAll: 'IRT' | 'IRR', clock: Date) {
    const currency = this.unit(stores, unitOfAll);
    // A workspace has one reporting day, but each store has its own calendar.
    // Use the latest store day for workspace entries and keep each sale's
    // settlement on that store's own day below.
    const storeDays = stores.map((store) => dayNumber(localDate(zoneOf(store).name, clock)));
    const today = storeDays.length ? Math.max(...storeDays) : dayNumber(localDate('UTC', clock));
    const start = dayNumber(since);

    const channels = channelsOf(stores);
    const tagged = <T extends { channel: string }>(row: T): T =>
      ({ ...row, channel: channels.has(matching(row.channel)) ? matching(row.channel) : '' });

    const gateways = new Map<string, { channel: string; name: string; received: number; pending: number; kept: number; next: Map<number, number>; settles: boolean }>();
    /** By day and gateway. */
    const settled = new Map<string, Move>();
    const coming: Move[] = [];
    for (const [index, store] of stores.entries()) {
      const { rate } = units(store, stores.length > 1 ? unitOfAll : undefined);
      const terms = new Map((store.gatewayFees ?? []).map((f) => [matching(f.gateway), f as GatewayTerms]));
      const tz = zoneOf(store);
      const storeToday = storeDays[index]!;
      const channelFor = channelBy(store);
      const sales = sql.join(store.saleStatuses.filter((s) => s !== 'refunded').map((s) => sql`${s}`), sql`, `);
      const { rows } = await this.db.execute<{ day: string; method: string; amount: string }>(sql`
        select to_char(coalesce(o.paid_at, o.created_at) at time zone ${tz.sql}, 'YYYY-MM-DD') as day, o.payment_method as method,
          sum(greatest(0, o.total - coalesce((select sum(r.total) from refunds r where r.store_id = o.store_id and r.order_id = o.order_id), 0)) * ${rate}) as amount
        from orders o
        where o.store_id = ${store.id} and not o.deleted and o.status in (${sales})
          and coalesce(o.paid_at, o.created_at) >= ${isoDay(start - LONGEST_SETTLEMENT)}
        group by 1, 2`);
      for (const row of rows) {
        const name = normalize(row.method) || 'نامشخص';
        const key = matching(name);
        const own = terms.get(key);
        const channel = channelFor(row.method);
        const found = gateways.get(`${channel}:${key}`) ?? { channel, name, received: 0, pending: 0, kept: 0, next: new Map<number, number>(), settles: false };
        gateways.set(`${channel}:${key}`, found);
        if (own?.stages?.length) found.settles = true;
        const paid = Number(row.amount);
        const share = (own ? feeAt(own, row.day) : 0) / 100;
        for (const [day, part] of payouts(dayNumber(row.day), paid * (1 - share), own?.stages)) {
          if (day < start || !part) continue;
          found.kept += part * share / (1 - share || 1);
          if (day <= storeToday) {
            found.received += part;
            const at = `${day}:${channel}:${key}`;
            const move = settled.get(at) ?? { day, amount: 0, flow: 'gateway' as const, title: `واریز ${found.name}`, gateway: found.name, channel };
            move.amount += part;
            settled.set(at, move);
          } else {
            found.pending += part;
            found.next.set(day, (found.next.get(day) ?? 0) + part);
            coming.push({ day, amount: part, flow: 'gateway', title: found.name, channel });
          }
        }
      }
    }

    const entries = (await this.db.select().from(expenses).where(eq(expenses.workspaceId, workspaceId)).orderBy(expenses.date, expenses.createdAt)).map(tagged);
    const written = (await this.db.select().from(cheques).where(eq(cheques.workspaceId, workspaceId)).orderBy(cheques.due, cheques.createdAt)).map(tagged);
    const rial: Record<string, number> = { IRT: 10, IRR: 1 };
    const worth: Worth = (amount, from) => (from === currency ? Number(amount) : Number(amount) * (rial[from] ?? 0) / (rial[currency] ?? 1));

    // Written-down payments are looked ahead a few months, or as far as money is owed.
    let end = monthStart(today);
    for (let i = 0; i <= AHEAD; i++) end = nextMonth(end);
    const owed = [
      ...coming.map((m) => m.day),
      ...written.filter((c) => c.status === 'pending').map((c) => dayNumber(c.due)),
      ...entries.filter((e) => e.due && !e.paidOn).map((e) => dayNumber(e.due!)),
    ];
    for (const day of owed) while (day >= end) end = nextMonth(end);

    const moved: Move[] = [...settled.values()];
    const put = (move: Move) => { if (move.day >= start) (move.day <= today ? moved : coming).push(move); };
    for (const e of entries) {
      const move = { amount: worth(e.amount, e.currency), flow: e.kind, title: e.title, category: e.category as Category, id: e.id, channel: e.channel };
      if (!e.due) {
        for (const day of occurrences(e, end - 1)) put({ ...move, day });
        // Single payments planned beyond the horizon are still to be listed.
        if (!e.monthly && dayNumber(e.date) >= end) put({ ...move, day: dayNumber(e.date) });
      } else if (!e.paidOn) {
        // Owed: any day now once its date has passed.
        coming.push({ ...move, day: Math.max(today, dayNumber(e.due)), title: `نسیه: ${e.title}` });
      } else if (e.paidBy === 'cash') {
        put({ ...move, day: dayNumber(e.paidOn), title: `پرداخت نسیه: ${e.title}` });
      }
    }
    for (const c of written) {
      if (c.status !== 'cleared' && c.status !== 'pending') continue;
      const flow: Flow = c.direction === 'in' ? (c.kind === 'capital' || c.kind === 'loan' ? c.kind : 'sale') : (c.kind as Flow);
      const move = {
        amount: worth(c.amount, c.currency), flow, id: c.id, category: c.category as Category, channel: c.channel,
        title: `چک ${c.direction === 'in' ? 'از' : 'به'} ${c.party}`,
      };
      // A cheque still waiting moves money on its due date, or any day now when that has passed.
      if (c.status === 'pending') coming.push({ ...move, day: Math.max(today, dayNumber(c.due)) });
      else put({ ...move, day: dayNumber(c.statusOn!) });
    }
    moved.sort((a, b) => a.day - b.day || signed(b) - signed(a));
    coming.sort((a, b) => a.day - b.day);
    return { currency, today, start, end, channels, gateways: [...gateways.values()], entries, written, worth, moved, coming };
  }

  /** What belongs to one gateway group; '' is what belongs to none. */
  private only<T extends Awaited<ReturnType<CashService['gather']>>>(data: T, channel?: string): T {
    if (channel === undefined) return data;
    const own = <R extends { channel: string }>(rows: R[]) => rows.filter((r) => r.channel === channel);
    return { ...data, gateways: own(data.gateways), entries: own(data.entries), written: own(data.written), moved: own(data.moved), coming: own(data.coming) };
  }

  async report(workspaceId: string, stores: ReportStore[], since: string, period: Period, unitOfAll: 'IRT' | 'IRR', clock = new Date(), channel?: string) {
    const data = await this.gather(workspaceId, stores, since, unitOfAll, clock);
    const { currency, today, start, end, channels, gateways, entries, written, worth, moved, coming } = this.only(data, channel);
    // The same gateway may sit in different groups in different stores.
    const byName = new Map<string, (typeof gateways)[number]>();
    for (const g of gateways) {
      const key = matching(g.name);
      const found = byName.get(key);
      if (!found) byName.set(key, { ...g, next: new Map(g.next) });
      else {
        found.received += g.received;
        found.pending += g.pending;
        found.kept += g.kept;
        found.settles ||= g.settles;
        for (const [day, amount] of g.next) found.next.set(day, (found.next.get(day) ?? 0) + amount);
      }
    }
    const cash = total(moved, signed);
    const waiting = written.filter((c) => c.status === 'pending');

    const months: { from: string; incoming: number; outgoing: number; balance: number }[] = [];
    let balance = cash;
    for (let month = monthStart(today); month < end; month = nextMonth(month)) {
      const within = coming.filter((m) => m.day >= month && m.day < nextMonth(month));
      const into = total(within.filter((m) => FLOWS_IN.includes(m.flow)), (m) => m.amount);
      const out = total(within.filter((m) => !FLOWS_IN.includes(m.flow)), (m) => m.amount);
      balance += into - out;
      months.push({ from: isoDay(month), incoming: round(into), outgoing: round(out), balance: round(balance) });
    }

    return {
      since, currency, today: isoDay(today),
      channels: [...channels].map(([id, name]) => ({ id, name })),
      cash: round(cash), received: sum(moved, 'gateway'), collected: sum(moved, 'sale'),
      spent: {
        expenses: sum(moved, 'expense'),
        purchases: sum(moved, 'purchase', 'settlement'),
        other: sum(moved, 'asset', 'repayment', 'vat', 'draw'),
        added: sum(moved, 'capital', 'loan'),
      },
      pending: round(total(gateways, (g) => g.pending)),
      waiting: {
        in: round(total(waiting.filter((c) => c.direction === 'in'), (c) => worth(c.amount, c.currency))),
        out: round(total(waiting.filter((c) => c.direction === 'out'), (c) => worth(c.amount, c.currency))),
        /** Past their day with nothing said about them. */
        overdue: waiting.filter((c) => dayNumber(c.due) < today).length,
      },
      cheques: written.map((c) => ({
        id: c.id, direction: c.direction, party: c.party, number: c.number, issued: c.issued, due: c.due, kind: c.kind,
        category: c.category as Category,
        amount: round(worth(c.amount, c.currency)), vat: round(worth(c.vat, c.currency)), cost: c.cost === null ? null : round(worth(c.cost, c.currency)),
        status: c.status, statusOn: c.statusOn, spentTo: c.spentTo, spentKind: c.spentKind, channel: c.channel,
      })),
      months,
      gateways: [...byName.values()].filter((g) => g.received || g.pending).map((g) => {
        const next = [...g.next].sort((a, b) => a[0] - b[0])[0];
        return {
          name: g.name, settles: g.settles, received: round(g.received), pending: round(g.pending), kept: round(g.kept),
          next: next ? { date: isoDay(next[0]), amount: round(next[1]) } : null,
        };
      }).sort((a, b) => b.pending - a.pending || b.received - a.received),
      upcoming: coming.filter((m) => !FLOWS_IN.includes(m.flow))
        .map((m) => ({ id: m.id!, date: isoDay(m.day), title: m.title, amount: round(m.amount) })),
      entries: entries.map((e) => ({
        id: e.id, title: e.title, kind: e.kind, category: e.category as Category, monthly: e.monthly, date: e.date, until: e.until,
        party: e.party, due: e.due, paidOn: e.paidOn, channel: e.channel, source: e.source, amount: round(worth(e.amount, e.currency)), vat: round(worth(e.vat, e.currency)),
      })).reverse(),
      profit: await this.net(stores, entries, written, worth, start, today, period, unitOfAll, clock, channel),
    };
  }

  /** The accountant's reports: profit and loss and cash flow by Jalali month, what is owed, and every movement of money. */
  async books(workspaceId: string, stores: ReportStore[], since: string, count: number, unitOfAll: 'IRT' | 'IRR', clock = new Date(), channel?: string) {
    const data = await this.gather(workspaceId, stores, since, unitOfAll, clock);
    const { currency, today, start, channels, gateways, entries, written, worth, moved, coming } = this.only(data, channel);

    // Newest first, and none from before counting began.
    const spans: { from: number; to: number }[] = [];
    for (let month = monthStart(today), i = 0; i < count && nextMonth(month) > start; month = previousMonth(month), i++) {
      spans.push({ from: Math.max(start, month), to: Math.min(today, nextMonth(month) - 1) });
    }
    const statements: Statement[] = [];
    for (const span of spans) statements.push(await this.statement(stores, entries, written, worth, span.from, span.to, unitOfAll, clock, channel));

    const flows = spans.map(({ from, to }) => {
      const within = moved.filter((m) => m.day >= from && m.day <= to);
      const opening = total(moved.filter((m) => m.day < from), signed);
      return {
        opening: round(opening), closing: round(opening + total(within, signed)),
        by: Object.fromEntries((Object.keys(FLOWS) as Flow[]).map((f) => [f, sum(within, f)])) as Record<Flow, number>,
      };
    });

    const owedBy = (day: number, amount: number, title: string) => ({ date: isoDay(day), title, amount: round(amount), days: day - today });
    const dues = {
      receivable: [
        ...coming.filter((m) => m.flow === 'gateway').map((m) => owedBy(m.day, m.amount, `تسویهٔ ${m.title}`)),
        ...written.filter((c) => c.status === 'pending' && c.direction === 'in')
          .map((c) => owedBy(dayNumber(c.due), worth(c.amount, c.currency), `چک از ${c.party}`)),
      ].sort((a, b) => a.days - b.days),
      payable: [
        ...written.filter((c) => c.status === 'pending' && c.direction === 'out')
          .map((c) => owedBy(dayNumber(c.due), worth(c.amount, c.currency), `چک به ${c.party}`)),
        ...entries.filter((e) => e.due && !e.paidOn)
          .map((e) => owedBy(dayNumber(e.due!), worth(e.amount, e.currency), `نسیه به ${e.party} (${e.title})`)),
      ].sort((a, b) => a.days - b.days),
    };

    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
    const inventory = await this.inventory(stores, unitOfAll);
    const openings = workspace?.openings;
    /** The stock and what was owned before counting began belong to no one group. */
    const sheetOf = (part: typeof data, vatOwed: number, id?: string) => {
      const shared = !id;
      return balanceSheet({
        entries: part.entries, written: part.written, worth, today, moved: part.moved, vat: vatOwed,
        inventory: shared ? inventory.value : 0,
        cash: total(part.moved, signed), gateways: total(part.gateways, (g) => g.pending),
        openings: {
          assets: shared && openings ? worth(openings.assets, openings.currency) : 0,
          loans: shared && openings ? worth(openings.loans, openings.currency) : 0,
        },
      });
    };
    const vat = await this.vat(stores, entries, written, worth, start, today, unitOfAll, channel);

    // The whole business beside each group, over the same days; the groups and the rest add up to the whole.
    const columns: { id: string; name: string; statement: Statement; incoming: number; outgoing: number; sheet: ReturnType<typeof balanceSheet> }[] = [];
    if (channels.size && spans.length) {
      const from = spans.at(-1)!.from;
      for (const [id, name] of [[undefined, 'کل کسب‌وکار'], ...channels, ['', 'بدون دسته']] as [string | undefined, string][]) {
        const part = this.only(data, id);
        const within = part.moved.filter((m) => m.day >= from);
        const owedVat = await this.vat(stores, part.entries, part.written, worth, start, today, unitOfAll, id);
        const statement = await this.statement(stores, part.entries, part.written, worth, from, today, unitOfAll, clock, id);
        columns.push({
          id: id ?? '*', name, statement: { ...statement, items: [] },
          incoming: round(total(within.filter((m) => FLOWS_IN.includes(m.flow)), (m) => m.amount)),
          outgoing: round(total(within.filter((m) => !FLOWS_IN.includes(m.flow)), (m) => m.amount)),
          sheet: sheetOf(part, owedVat.owed, id),
        });
      }
    }

    // A gateway's deposits belong to the group it is in.
    const channelFors = stores.map(channelBy);
    const paidIn = (await this.db.select().from(deposits).where(eq(deposits.workspaceId, workspaceId)).orderBy(deposits.date, deposits.createdAt))
      .filter((d) => channel === undefined || channel === (channelFors.map((of) => of(d.gateway)).find(Boolean) ?? ''));

    let balance = 0;
    return {
      vat,
      inventory,
      channels: [...channels].map(([id, name]) => ({ id, name })),
      comparison: columns,
      parties: parties(entries, written, worth, today),
      balanceSheet: sheetOf(this.only(data, channel), vat.owed, channel),
      reconciliation: reconcile(
        spans, moved, paidIn.map((d) => ({ id: d.id, gateway: d.gateway, date: d.date, amount: round(worth(d.amount, d.currency)) })),
        [...new Set(gateways.map((g) => g.name))],
      ),
      currency, since, today: isoDay(today),
      months: spans.map((s, i) => ({ from: isoDay(s.from), to: isoDay(s.to), statement: statements[i]!, flow: flows[i]! })),
      dues,
      ledger: moved.map((m) => {
        balance += signed(m);
        return {
          date: isoDay(m.day), title: m.title, flow: m.flow, category: m.flow === 'expense' ? m.category ?? '' : null,
          amount: round(signed(m)), balance: round(balance),
        };
      }),
    };
  }

  /**
   * What is left of a period's sales after everything: the gross profit of the profit report (cost of the
   * goods and the gateways' share taken off), with the shipping and fees customers paid and the sales paid by
   * cheque outside the site, less the expenses. A sale by cheque belongs to the day the cheque was taken, an
   * expense by cheque to its due date, one bought on account to the day of buying; one that bounced is left out.
   */
  private async statement(stores: ReportStore[], entries: Entry[], written: Cheque[], worth: Worth, from: number, to: number,
    unitOfAll: 'IRT' | 'IRR', clock: Date, channel?: string): Promise<Statement> {
    const query = { preset: 'custom' as const, from: isoDay(from), to: isoDay(to), compare: 'previous' as const };
    const { current } = await this.profits.profit(stores, query, clock, unitOfAll, channel);
    let charged = 0;
    for (const store of stores) {
      const { rate } = units(store, stores.length > 1 ? unitOfAll : undefined);
      const tz = zoneOf(store);
      const sales = sql.join(store.saleStatuses.filter((s) => s !== 'refunded').map((s) => sql`${s}`), sql`, `);
      const channelFor = channelBy(store);
      const { rows } = await this.db.execute<{ method: string; amount: string }>(sql`
        select o.payment_method as method, coalesce(sum(greatest(0, o.shipping_total + o.fee_total
          - coalesce((select sum(r.shipping) from refunds r where r.store_id = o.store_id and r.order_id = o.order_id), 0)) * ${rate}), 0) as amount
        from orders o
        where o.store_id = ${store.id} and not o.deleted and o.status in (${sales})
          and (coalesce(o.paid_at, o.created_at) at time zone ${tz.sql})::date between ${isoDay(from)}::date and ${isoDay(to)}::date
        group by 1`);
      charged += total(rows.filter((r) => channel === undefined || channelFor(r.method) === channel), (r) => Number(r.amount));
    }
    const within = (iso: string) => dayNumber(iso) >= from && dayNumber(iso) <= to;
    const items: Statement['items'] = [];
    const spend = (day: number, title: string, amount: number, category: string) =>
      items.push({ date: isoDay(day), title, amount: round(amount), category: (Object.hasOwn(CATEGORIES, category) ? category : '') as Category });
    for (const e of entries) {
      if (e.kind !== 'expense') continue;
      for (const day of occurrences(e, to)) if (day >= from) spend(day, e.title, worth(e.amount, e.currency) - worth(e.vat, e.currency), e.category);
    }
    const outside = { sales: 0, cost: 0, unknown: 0 };
    for (const c of written) {
      if (c.status === 'bounced') continue;
      const amount = worth(c.amount, c.currency);
      if (c.direction === 'out') {
        if (c.kind === 'expense' && within(c.due)) spend(dayNumber(c.due), `چک به ${c.party}`, amount - worth(c.vat, c.currency), c.category);
        continue;
      }
      if (c.status === 'spent' && c.spentKind === 'expense' && within(c.statusOn!)) {
        spend(dayNumber(c.statusOn!), `خرج چک ${c.party} برای ${c.spentTo}`, amount, c.category);
      }
      // Borrowed or put-in money is not a sale.
      if (c.kind || !within(c.issued)) continue;
      if (c.cost === null) outside.unknown += amount - worth(c.vat, c.currency);
      else {
        outside.sales += amount - worth(c.vat, c.currency);
        outside.cost += worth(c.cost, c.currency);
      }
    }
    const byCategory: Partial<Record<Category, number>> = {};
    for (const item of items) byCategory[item.category] = round((byCategory[item.category] ?? 0) + item.amount);
    const spent = total(items, (i) => i.amount);
    return {
      sales: current.costedSales, cost: current.cost, fee: current.fee, returned: current.bareRefunds,
      charged: round(charged), expenses: round(spent),
      chequeSales: round(outside.sales), chequeCost: round(outside.cost), chequeUnknown: round(outside.unknown),
      net: round(current.profit + charged + outside.sales - outside.cost - spent),
      /** Sales with no known cost; they are in neither the sales above nor the profit. */
      unknownSales: current.unknownSales,
      byCategory, items: items.sort((a, b) => a.date.localeCompare(b.date)),
    };
  }

  /** Value added tax by Jalali season: what was taken on sales, less what was paid on buying. */
  private async vat(stores: ReportStore[], entries: Entry[], written: Cheque[], worth: Worth, start: number, today: number, unitOfAll: 'IRT' | 'IRR', channel?: string) {
    const seasonOf = (day: number) => {
      const { year, month } = toJalali(day);
      return findMonth(year, month - ((month - 1) % 3));
    };
    const seasons = new Map<number, { base: number; output: number; input: number }>();
    for (let season = seasonOf(start); season <= today; season = nextMonth(nextMonth(nextMonth(season)))) {
      seasons.set(season, { base: 0, output: 0, input: 0 });
    }
    const at = (day: number) => (day >= start && day <= today ? seasons.get(seasonOf(day)) : undefined);
    for (const store of stores) {
      const { rate } = units(store, stores.length > 1 ? unitOfAll : undefined);
      const tz = zoneOf(store);
      const sales = sql.join(store.saleStatuses.filter((s) => s !== 'refunded').map((s) => sql`${s}`), sql`, `);
      const channelFor = channelBy(store);
      const { rows } = await this.db.execute<{ day: string; method: string; base: string; tax: string }>(sql`
        select to_char(coalesce(o.paid_at, o.created_at) at time zone ${tz.sql}, 'YYYY-MM-DD') as day, o.payment_method as method,
          sum(greatest(0, o.total - o.total_tax - coalesce(r.total - r.tax, 0)) * ${rate}) as base,
          sum(greatest(0, o.total_tax - coalesce(r.tax, 0)) * ${rate}) as tax
        from orders o
        left join (select order_id, sum(total) as total, sum(tax) as tax from refunds where store_id = ${store.id} group by order_id) r
          on r.order_id = o.order_id
        where o.store_id = ${store.id} and not o.deleted and o.status in (${sales})
          and coalesce(o.paid_at, o.created_at) >= ${isoDay(start - 1)}
        group by 1, 2`);
      for (const row of rows.filter((r) => channel === undefined || channelFor(r.method) === channel)) {
        const season = at(dayNumber(row.day));
        if (season) {
          season.base += Number(row.base);
          season.output += Number(row.tax);
        }
      }
    }
    let paid = 0;
    const bought = (day: number, tax: number) => { const season = at(day); if (season) season.input += tax; };
    for (const e of entries) {
      const days = occurrences(e, today).filter((day) => day >= start);
      if (e.kind === 'vat') paid += worth(e.amount, e.currency) * days.length;
      else for (const day of days) bought(day, worth(e.vat, e.currency));
    }
    for (const c of written) {
      if (c.status === 'bounced') continue;
      if (c.kind === 'vat' && c.status === 'cleared' && dayNumber(c.statusOn!) >= start) paid += worth(c.amount, c.currency);
      if (c.direction === 'out') bought(dayNumber(c.kind === 'expense' ? c.due : c.issued), worth(c.vat, c.currency));
      else if (!c.kind) {
        const season = at(dayNumber(c.issued));
        if (season) {
          season.base += worth(c.amount, c.currency) - worth(c.vat, c.currency);
          season.output += worth(c.vat, c.currency);
        }
      }
    }
    const list = [...seasons].reverse().map(([season, f]) => {
      const { year, month } = toJalali(season);
      return { year, season: (month + 2) / 3, base: round(f.base), output: round(f.output), input: round(f.input), net: round(f.output - f.input) };
    });
    return { seasons: list, paid: round(paid), owed: round(total(list, (s) => s.net) - paid) };
  }

  /**
   * The stock on the shelves at what it cost: the cost the site gives, or else the one the piece was last sold
   * with. Pieces with neither are counted apart, never valued at nothing.
   */
  private async inventory(stores: ReportStore[], unitOfAll: 'IRT' | 'IRR') {
    const rows: { product: string; quantity: number; value: number; estimated: boolean }[] = [];
    let unknownPieces = 0;
    let uncounted = 0;
    for (const store of stores) {
      // Costs are in the shop's own money.
      const { shown } = units(store, stores.length > 1 ? unitOfAll : undefined);
      const rial: Record<string, number> = { IRT: 10, IRR: 1 };
      const rate = shown === store.currency ? 1 : (rial[store.currency] ?? 0) / (rial[shown] ?? 1);
      const found = await this.db.execute<{ product: string; variation: string; name: string; quantity: string | null; cost: string | null; sold: string | null }>(sql`
        with last as (
          select distinct on (i.product_id, i.variation_id) i.product_id, i.variation_id, i.unit_cost
          from order_items i join orders o on o.store_id = i.store_id and o.order_id = i.order_id
          where i.store_id = ${store.id} and not o.deleted and i.unit_cost is not null
          order by i.product_id, i.variation_id, o.created_at desc)
        select s.product_id as product, s.variation_id as variation, concat_ws(' - ', s.product_name, nullif(s.name, '')) as name,
          s.quantity, s.cost,
          coalesce(l.unit_cost, case when s.variation_id = 0 then (select avg(unit_cost) from last where product_id = s.product_id) end) as sold
        from stock s left join last l on l.product_id = s.product_id and l.variation_id = s.variation_id
        where s.store_id = ${store.id} and s.status <> 'outofstock'`);
      for (const r of found.rows) {
        if (r.quantity === null) { uncounted += 1; continue; }
        const quantity = Number(r.quantity);
        if (quantity <= 0) continue;
        const cost = r.cost ?? r.sold;
        if (cost === null) unknownPieces += quantity;
        else rows.push({ product: r.name, quantity, value: Number(cost) * quantity * rate, estimated: r.cost === null });
      }
    }
    rows.sort((a, b) => b.value - a.value);
    return {
      value: round(total(rows, (r) => r.value)), pieces: round(total(rows, (r) => r.quantity)),
      estimatedValue: round(total(rows.filter((r) => r.estimated), (r) => r.value)),
      unknownPieces: round(unknownPieces), uncounted,
      rows: rows.map((r) => ({ ...r, value: round(r.value) })),
    };
  }

  private async net(stores: ReportStore[], entries: Entry[], written: Cheque[], worth: Worth, start: number, today: number,
    period: Period, unitOfAll: 'IRT' | 'IRR', clock: Date, channel?: string) {
    const thisMonth = monthStart(today);
    const from = Math.max(start, period === 'month' ? thisMonth : period === 'last' ? previousMonth(thisMonth) : start);
    const to = period === 'last' ? thisMonth - 1 : today;
    if (from > to || !stores.length) return { period, from: null, to: null };
    const { byCategory: _, items: __, ...figures } = await this.statement(stores, entries, written, worth, from, to, unitOfAll, clock, channel);
    return { period, from: isoDay(from), to: isoDay(to), ...figures };
  }
}
