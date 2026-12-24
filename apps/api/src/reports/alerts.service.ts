import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { FollowupService } from '../followups/followups.service.js';
import { matching, normalize } from './breakdown.service.js';
import { dayNumber, isoDay } from './jalali.js';
import { ReportService, type ReportStore } from './report.service.js';
import { StockService } from './stock.service.js';

const HOUR = 3_600_000;
/** How many earlier weeks say what is usual, and how few are too few to say anything. */
const WEEKS = 8;
const FEWEST_WEEKS = 4;
/** Fewer orders than this a day, or a part of one, swing too much by chance to be judged. */
const FEWEST_USUAL = 5;
/** Stock arrives every hour, so a connected shop this silent has stopped sending. */
const SILENT_HOURS = 6;

export interface Alert {
  key: string; store: string; storeName: string;
  level: 'bad' | 'warn' | 'good';
  title: string; detail: string;
  /** The page that shows more. */
  to: string;
}

/** Each kind of warning an owner can turn off. */
export const ALERT_KINDS = ['silent', 'today', 'yesterday', 'refunds', 'delayed', 'gateway', 'out', 'soon'] as const;

type Watched = ReportStore & {
  secret?: string | null; stockAt?: Date | null; lastSyncAt?: Date | null; alerts?: { off: string[]; delayedDays: number };
};

const fa = (v: number) => Math.round(v).toLocaleString('fa-IR');
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/**
 * What is unlike usual today. Sales are compared by number of orders, which no single large order
 * distorts and which may be shown to members who do not see amounts.
 */
@Injectable()
export class AlertService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ReportService) private readonly reports: ReportService,
    @Inject(StockService) private readonly stocks: StockService,
    @Inject(FollowupService) private readonly followups: FollowupService,
  ) {}

  /** `details` adds what belongs to the breakdown section: gateways and stock. */
  async alerts(list: Watched[], details: boolean, clock = new Date(), lookup = false) {
    const { stores } = await this.reports.scope(list, { preset: 'today', compare: 'previous' }, clock);
    const found: Alert[] = [];
    for (const { store: base, tz, now } of stores) {
      const store = base as Watched;
      const add = (key: string, level: Alert['level'], title: string, detail: string, to: string) =>
        found.push({ key: `${store.id}:${key}`, store: store.id, storeName: store.name ?? '', level, title, detail, to });

      // Without fresh data every comparison would only say that the data is missing.
      const heard = Math.max(store.lastSyncAt?.getTime() ?? 0, store.stockAt?.getTime() ?? 0);
      // Only plugins that send stock are heard from when nothing is sold.
      if (store.secret && store.stockAt && clock.getTime() - heard > SILENT_HOURS * HOUR) {
        add('silent', 'bad', 'داده از سایت نمی‌رسد',
          `${fa((clock.getTime() - heard) / HOUR)} ساعت است چیزی دریافت نشده؛ افزونه و سایت را بررسی کنید.`, '/stores');
        continue;
      }

      const sales = sql.join([...new Set([...store.saleStatuses, 'refunded'])].map((s) => sql`${s}`), sql`, `);
      const sold = await this.db.execute<{ day: string; all: string; sofar: string }>(sql`
        select to_char(t, 'YYYY-MM-DD') as day, count(*) as all,
          count(*) filter (where extract(epoch from t::time) < ${now.second}) as sofar
        from (select coalesce(o.paid_at, o.created_at) at time zone ${tz} as t from orders o
          where o.store_id = ${store.id} and not o.deleted and o.status in (${sales})) x
        group by 1`);
      const days = new Map(sold.rows.map((r) => [dayNumber(r.day), { all: Number(r.all), sofar: Number(r.sofar) }]));
      const first = Math.min(...days.keys());
      /** The same weekday of earlier weeks, as far back as the store has sales. */
      const usual = (day: number, field: 'all' | 'sofar') => {
        const past = Array.from({ length: WEEKS }, (_, i) => day - 7 * (i + 1)).filter((d) => d >= first);
        return past.length < FEWEST_WEEKS ? undefined : median(past.map((d) => days.get(d)?.[field] ?? 0));
      };

      const today = days.get(now.day)?.sofar ?? 0;
      const expected = usual(now.day, 'sofar');
      if (expected !== undefined && expected >= FEWEST_USUAL && today <= expected * 0.4) {
        add('today', 'bad', 'فروش امروز خیلی کمتر از همیشه است',
          `تا این ساعت ${fa(today)} سفارش؛ در همین روز هفته معمولاً حدود ${fa(expected)}. درگاه و صفحهٔ خرید سایت را امتحان کنید.`, '/time');
      }
      const last = days.get(now.day - 1)?.all ?? 0;
      const normal = usual(now.day - 1, 'all');
      if (normal !== undefined && normal >= FEWEST_USUAL && last <= normal * 0.5) {
        add('yesterday', 'warn', 'فروش دیروز کمتر از معمول بود', `${fa(last)} سفارش؛ معمولاً حدود ${fa(normal)}.`, '/breakdown');
      } else if (normal !== undefined && last >= Math.max(normal * 2, normal + FEWEST_USUAL)) {
        add('yesterday', 'good', 'دیروز فروش خیلی خوب بود', `${fa(last)} سفارش؛ معمولاً حدود ${fa(normal)}.`, '/breakdown');
      }

      // Refunds of the last seven days against the weeks before them.
      const refunded = await this.db.execute<{ week: number; count: string }>(sql`
        select floor((${now.day} - ((r.created_at at time zone ${tz})::date - date '1970-01-01')) / 7)::int as week, count(*) as count
        from refunds r where r.store_id = ${store.id} group by 1`);
      const weeks = new Map(refunded.rows.map((r) => [Number(r.week), Number(r.count)]));
      const past = Math.min(WEEKS, Math.floor((now.day - first) / 7) - 1);
      const recent = weeks.get(0) ?? 0;
      if (past >= FEWEST_WEEKS) {
        const average = Array.from({ length: past }, (_, i) => weeks.get(i + 1) ?? 0).reduce((a, b) => a + b, 0) / past;
        if (recent >= 3 && recent >= average * 2) {
          add('refunds', 'warn', 'مرجوعی زیاد شده',
            `${fa(recent)} مرجوعی در ۷ روز اخیر؛ معمولاً ${average < 0.5 ? 'تقریباً هیچ' : `حدود ${fa(average)}`} در هفته.`, '/breakdown');
        }
      }

      if (lookup) await this.delayed(store, clock, add);

      if (!details) continue;
      await this.gateways(store, sales, clock, add);
      await this.stock(store, clock, add);
    }
    const order = { bad: 0, warn: 1, good: 2 };
    const off = new Map((list).map((s) => [s.id, new Set(s.alerts?.off)]));
    return { since: isoDay(stores[0]!.now.day), alerts: found.filter((a) => !off.get(a.store)!.has(a.key.split(':')[1]!)).sort((a, b) => order[a.level] - order[b.level]) };
  }

  /** Paid orders left waiting, in a shop that does mark orders completed. */
  private async delayed(store: Watched, clock: Date, add: (key: string, level: Alert['level'], title: string, detail: string, to: string) => void) {
    const days = store.alerts?.delayedDays ?? 3;
    const { rows, unused } = await this.followups.delayed([store], days, false, clock);
    // A month old and still waiting is more likely forgotten than late.
    const late = rows.filter((r) => r.days <= 30);
    if (!unused.length && late.length) {
      add('delayed', 'warn', `${fa(late.length)} سفارش بیش از ${fa(days)} روز معطل مانده`, `قدیمی‌ترین ${fa(late[0]!.days)} روز پیش پرداخت شده است.`, days === 3 ? '/followups?list=late' : `/followups?list=late&days=${days}`);
    }
  }

  /** A gateway losing far more orders in the last two days than in the month before. */
  private async gateways(store: Watched, sales: ReturnType<typeof sql.join>, clock: Date, add: (key: string, level: Alert['level'], title: string, detail: string, to: string) => void) {
    const recent = new Date(clock.getTime() - 48 * HOUR).toISOString();
    const earlier = new Date(clock.getTime() - 32 * 24 * HOUR).toISOString();
    const { rows } = await this.db.execute<{ method: string; recent: boolean; paid: string; lost: string }>(sql`
      select o.payment_method as method, o.created_at >= ${recent} as recent,
        count(*) filter (where o.status in (${sales})) as paid,
        count(*) filter (where o.status in ('failed', 'cancelled') and o.status not in (${sales})) as lost
      from orders o where o.store_id = ${store.id} and not o.deleted and o.created_at >= ${earlier}
        and o.created_at <= ${clock.toISOString()}
      group by 1, 2`);
    const found = new Map<string, { name: string; now: [number, number]; before: [number, number] }>();
    for (const r of rows) {
      const name = normalize(r.method) || 'نامشخص';
      const into = found.get(matching(name)) ?? { name, now: [0, 0], before: [0, 0] };
      const side = r.recent ? into.now : into.before;
      side[0] += Number(r.paid);
      side[1] += Number(r.lost);
      found.set(matching(name), into);
    }
    for (const [key, g] of found) {
      const tried = g.now[0] + g.now[1];
      const tries = g.before[0] + g.before[1];
      if (tried < 5 || tries < 10) continue;
      const share = g.now[1] / tried;
      const usual = g.before[1] / tries;
      if (share >= 0.4 && share >= usual + 0.25) {
        add(`gateway:${key}`, 'bad', `پرداخت‌های «${g.name}» زیاد ناموفق می‌شود`,
          `در ۴۸ ساعت اخیر ${fa(g.now[1])} سفارش از ${fa(tried)} به نتیجه نرسیده (${fa(share * 100)}٪؛ معمولاً ${fa(usual * 100)}٪).`, '/breakdown');
      }
    }
  }

  /** What sells and has run out, or will within a week. */
  private async stock(store: Watched, clock: Date, add: (key: string, level: Alert['level'], title: string, detail: string, to: string) => void) {
    if (!store.stockAt) return;
    const { rows } = await this.stocks.stock([store], 30, clock);
    const selling = rows.filter((r) => r.sold >= 3).sort((a, b) => b.perDay - a.perDay);
    const names = (list: typeof rows) => `${list.slice(0, 3).map((r) => (r.variation ? `${r.product} (${r.variation})` : r.product)).join('، ')}${list.length > 3 ? ` و ${fa(list.length - 3)} مورد دیگر` : ''}`;
    const out = selling.filter((r) => r.state === 'out');
    if (out.length) add('out', 'bad', `${fa(out.length)} کالای پرفروش تمام شده`, names(out), '/stock');
    const soon = selling.filter((r) => r.state === 'soon' && r.daysLeft! <= 7);
    if (soon.length) add('soon', 'warn', `${fa(soon.length)} کالا تا یک هفتهٔ دیگر تمام می‌شود`, names(soon), '/stock');
  }
}
