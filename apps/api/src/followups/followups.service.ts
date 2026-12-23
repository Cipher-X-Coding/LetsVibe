import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { followups } from '../db/schema.js';
import type { ReportStore } from '../reports/report.service.js';
import { units, type Money } from '../search/search.service.js';
import { phoneDigits } from '../search/text.js';

export const FOLLOWUP_DAYS = [7, 30, 90] as const;
/** A purchase this soon after a contact is counted as won back by it. */
const WON_WITHIN = 14 * 86_400_000;
/** A payment this young may still be going on. */
const SETTLING = 30 * 60_000;
/** How far back a paid order is still looked for; older ones are only counted. */
const DELAYED_WITHIN = 90;
const UNFINISHED = ['failed', 'cancelled', 'pending'];
/** A cart left alone this long is taken to be abandoned, and after this many days to be past calling about. */
const ABANDONED_AFTER = 3_600_000;
const ABANDONED_WITHIN = 7;

/** The lists someone can be contacted from. */
export const SOURCES = ['order', 'cart', 'due', 'slipping'] as const;
export type Source = (typeof SOURCES)[number];

export interface Followup {
  store: string; storeName: string; person: string; name: string; mobile: string;
  /** How many unfinished orders in the range; the rest describes the latest one. */
  attempts: number; last: string; status: string; gateway: string;
  items: { name: string; quantity: number }[];
  money?: Money;
  followed?: { at: string; by: string; note: string };
  /** Their first purchase after the latest attempt. */
  bought?: { at: string; money?: Money };
}

interface OrderRow {
  id: string; key: string; mobile: string; name: string; status: string; gateway: string; at: string; total: string;
  items: { name: string; quantity: number }[] | null;
}

/** The person behind an order: their phone however it was written, or else the order alone. */
const personOf = (o: { id: string; mobile: string }) => {
  const digits = phoneDigits(o.mobile);
  return digits.length >= 7 ? digits : `o:${o.id}`;
};

/** People who reached payment, did not complete it and have not bought since. */
@Injectable()
export class FollowupService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Paid orders that are still not marked completed after `days`. Meaningful only for a shop that does
   * mark them: `unused` names the stores that have completed none lately.
   */
  async delayed(stores: ReportStore[], days: number, amounts: boolean, clock = new Date(), unitOfAll?: 'IRT' | 'IRR') {
    const ago = (n: number) => new Date(clock.getTime() - n * 86_400_000).toISOString();
    const rows: {
      key: string; storeName: string; number: string; name: string; mobile: string; city: string; shipping: string;
      at: string; days: number; items: { name: string; quantity: number }[]; money?: Money;
    }[] = [];
    const unused: string[] = [];
    let older = 0;
    for (const store of stores) {
      const { shown, rate } = units(store, unitOfAll);
      const waiting = store.saleStatuses.filter((s) => s !== 'completed' && s !== 'refunded');
      const { rows: done } = await this.db.execute<{ n: string }>(sql`
        select count(*) as n from orders where store_id = ${store.id} and not deleted and status = 'completed' and created_at >= ${ago(DELAYED_WITHIN)}`);
      if (!Number(done[0]!.n)) unused.push(store.name ?? '');
      if (!waiting.length) continue;
      const found = (await this.db.execute(sql`
        select o.order_id::text as id, o.number, coalesce(o.customer->>'name', '') as name, coalesce(o.customer->>'mobile', '') as mobile,
          o.city, o.shipping_method as shipping, coalesce(o.paid_at, o.created_at) as at, o.total * ${rate} as total,
          coalesce(o.paid_at, o.created_at) < ${ago(DELAYED_WITHIN)} as old,
          (select jsonb_agg(jsonb_build_object('name', i.name, 'quantity', i.quantity) order by i.item_id)
            from order_items i where i.store_id = o.store_id and i.order_id = o.order_id) as items
        from orders o
        where o.store_id = ${store.id} and not o.deleted and o.status in (${sql.join(waiting.map((s) => sql`${s}`), sql`, `)})
          and coalesce(o.paid_at, o.created_at) <= ${ago(days)}
        order by at`)).rows as unknown as (OrderRow & { number: string; city: string; shipping: string; old: boolean })[];
      for (const o of found) {
        if (o.old) {
          older++;
          continue;
        }
        rows.push({
          key: `${store.id}:${o.id}`, storeName: store.name ?? '', number: o.number, name: o.name, mobile: o.mobile,
          city: o.city, shipping: o.shipping, at: new Date(o.at).toISOString(),
          days: Math.floor((clock.getTime() - new Date(o.at).getTime()) / 86_400_000),
          items: (o.items ?? []).map((i) => ({ name: i.name, quantity: Number(i.quantity) })),
          money: amounts ? { amount: Number(o.total), currency: shown } : undefined,
        });
      }
    }
    rows.sort((a, b) => a.at.localeCompare(b.at));
    return { days, within: DELAYED_WITHIN, older, unused, rows };
  }

  /** Carts left behind by people who then placed no order at all; an unfinished one is in `list`. */
  async carts(stores: (ReportStore & { cartsAt?: Date | null; anonymousCarts?: number; piiEnabled?: boolean })[], amounts: boolean, clock = new Date(), unitOfAll?: 'IRT' | 'IRR') {
    const since = new Date(clock.getTime() - ABANDONED_WITHIN * 86_400_000).toISOString();
    const until = new Date(clock.getTime() - ABANDONED_AFTER).toISOString();
    const rows: {
      store: string; storeName: string; person: string; name: string; mobile: string; at: string;
      items: { name: string; quantity: number }[]; money?: Money; followed?: { at: string; by: string; note: string };
    }[] = [];
    for (const store of stores) {
      const { shown } = units(store, unitOfAll);
      const factor = store.currency === shown ? 1 : store.currency === 'IRT' ? 10 : 0.1;
      const found = (await this.db.execute<{ at: string; name: string; phone: string; total: string; items: { name: string; quantity: number }[] }>(sql`
        select at, name, phone, total, items from carts
        where store_id = ${store.id} and at >= ${since} and at <= ${until} order by at desc`)).rows;
      const ordered = new Map<string, number>();
      for (const o of (await this.db.execute<{ mobile: string; at: string }>(sql`
        select customer->>'mobile' as mobile, max(created_at) as at from orders
        where store_id = ${store.id} and not deleted and customer is not null and created_at >= ${since} group by 1`)).rows) {
        const digits = phoneDigits(o.mobile ?? '');
        ordered.set(digits, Math.max(ordered.get(digits) ?? 0, +new Date(o.at)));
      }
      const marks = new Map((await this.db.execute<{ person: string; at: string; note: string; by: string }>(sql`
        select f.person, f.at, f.note, coalesce(u.name, '') as by from followups f left join users u on u.id = f.user_id
        where f.store_id = ${store.id} and f.at >= ${since} order by f.at`)).rows.map((m) => [m.person, m]));
      const seen = new Set<string>();
      for (const cart of found) {
        const person = phoneDigits(cart.phone);
        const at = new Date(cart.at);
        // One person may have carts on two devices; the latest is what they were after.
        if (person.length < 7 || seen.has(person)) continue;
        seen.add(person);
        if ((ordered.get(person) ?? 0) >= +at) continue;
        const mark = marks.get(person);
        rows.push({
          store: store.id, storeName: store.name ?? '', person, name: cart.name, mobile: cart.phone, at: at.toISOString(),
          items: cart.items, money: amounts ? { amount: Number(cart.total) * factor, currency: shown } : undefined,
          followed: mark && new Date(mark.at) >= at ? { at: new Date(mark.at).toISOString(), by: mark.by, note: mark.note } : undefined,
        });
      }
    }
    rows.sort((a, b) => b.at.localeCompare(a.at));
    return {
      within: ABANDONED_WITHIN,
      /** Stores whose plugin has never told of carts, or does not send who their owners are. */
      silent: stores.filter((s) => !s.cartsAt).map((s) => s.name ?? ''),
      unnamed: stores.filter((s) => s.cartsAt && !s.piiEnabled).map((s) => s.name ?? ''),
      anonymous: stores.reduce((n, s) => n + (s.anonymousCarts ?? 0), 0),
      rows,
    };
  }

  async list(stores: ReportStore[], days: number, amounts: boolean, clock = new Date(), unitOfAll?: 'IRT' | 'IRR') {
    const since = new Date(clock.getTime() - days * 86_400_000);
    const waiting: Followup[] = [];
    const followed: Followup[] = [];
    let noContact = 0;

    for (const store of stores) {
      const { shown, rate } = units(store, unitOfAll);
      const money = (v: number) => (amounts ? { amount: v, currency: shown } : undefined);
      const unfinished = UNFINISHED.filter((s) => !store.saleStatuses.includes(s));
      const sales = [...new Set([...store.saleStatuses, 'refunded'])];
      const list = (values: string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);
      const orders = async (statuses: string[], withItems: boolean) => (await this.db.execute(sql`
        select o.order_id as id, o.customer_key as key, coalesce(o.customer->>'mobile', '') as mobile,
          coalesce(o.customer->>'name', '') as name, o.status, o.payment_method as gateway,
          coalesce(o.paid_at, o.created_at) as at, o.total * ${rate} as total,
          ${withItems ? sql`(select jsonb_agg(jsonb_build_object('name', i.name, 'quantity', i.quantity) order by i.item_id)
            from order_items i where i.store_id = o.store_id and i.order_id = o.order_id)` : sql`null`} as items
        from orders o
        where o.store_id = ${store.id} and not o.deleted and o.status in (${list(statuses)})
          and coalesce(o.paid_at, o.created_at) >= ${since.toISOString()}
        order by at`)).rows as unknown as OrderRow[];

      const [attempts, purchases, marks] = await Promise.all([
        unfinished.length ? orders(unfinished, true) : [],
        orders(sales, false),
        this.db.execute(sql`select f.person, f.at, f.note, coalesce(u.name, '') as by
          from followups f left join users u on u.id = f.user_id where f.store_id = ${store.id} order by f.at`),
      ]);
      const contacted = new Map((marks.rows as unknown as { person: string; at: string; note: string; by: string }[])
        .map((m) => [m.person, { at: new Date(m.at).toISOString(), note: m.note, by: m.by }]));
      // A purchase may carry the same account as the attempt, or only the same phone.
      const bought = new Map<string, OrderRow[]>();
      for (const p of purchases) {
        for (const id of new Set([personOf(p), p.key && `k:${p.key}`])) {
          if (id) bought.set(id, [...(bought.get(id) ?? []), p]);
        }
      }

      const people = new Map<string, OrderRow[]>();
      for (const a of attempts) {
        if (clock.getTime() - new Date(a.at).getTime() < SETTLING) continue;
        const person = personOf(a);
        people.set(person, [...(people.get(person) ?? []), a]);
      }
      for (const [person, tries] of people) {
        const latest = tries.at(-1)!;
        const lastAt = new Date(latest.at);
        const theirs = [...(bought.get(person) ?? []), ...(latest.key ? bought.get(`k:${latest.key}`) ?? [] : [])];
        const mark = contacted.get(person);
        // After the contact when there was one, so that a later failed try does not hide a win.
        const later = theirs.filter((p) => new Date(p.at) > lastAt).sort((a, b) => +new Date(a.at) - +new Date(b.at))[0];
        const won = mark && theirs.filter((p) => new Date(p.at) > new Date(mark.at) && +new Date(p.at) - Date.parse(mark.at) <= WON_WITHIN)
          .sort((a, b) => +new Date(a.at) - +new Date(b.at))[0];
        if (person.startsWith('o:') && !latest.mobile) {
          noContact++;
          continue;
        }
        const row: Followup = {
          store: store.id, storeName: store.name ?? '', person, name: latest.name, mobile: latest.mobile,
          attempts: tries.length, last: lastAt.toISOString(), status: latest.status, gateway: latest.gateway,
          items: (latest.items ?? []).map((i) => ({ name: i.name, quantity: Number(i.quantity) })),
          money: money(Number(latest.total)), followed: mark,
        };
        const purchase = won || later;
        if (purchase) row.bought = { at: new Date(purchase.at).toISOString(), money: money(Number(purchase.total)) };
        // Bought without being contacted: nothing to do and nothing to claim.
        if (mark && (won || Date.parse(mark.at) >= lastAt.getTime())) followed.push(row);
        // An older contact was about an earlier try; this one is still to be followed.
        else if (!later) waiting.push({ ...row, followed: undefined });
      }
    }

    waiting.sort((a, b) => b.last.localeCompare(a.last));
    followed.sort((a, b) => b.followed!.at.localeCompare(a.followed!.at));
    const won = followed.filter((f) => f.bought && f.bought.at > f.followed!.at);
    /** Stores of different currencies are not added together. */
    const sum = (values: (Money | undefined)[]) => {
      const by = new Map<string, number>();
      for (const v of values) if (v) by.set(v.currency, (by.get(v.currency) ?? 0) + v.amount);
      return amounts ? [...by].map(([currency, amount]) => ({ amount, currency })) : undefined;
    };
    return {
      days, noContact, waiting, followed,
      totals: {
        waiting: waiting.length, followed: followed.length, bought: won.length,
        waitingMoney: sum(waiting.map((f) => f.money)), boughtMoney: sum(won.map((f) => f.bought!.money)),
      },
    };
  }

  /**
   * What came of the contacts made in the last `days`: who bought within WON_WITHIN of one, and for how
   * much. A purchase counts once, for the last contact before it; a fully refunded one does not count.
   * It does not follow that they bought because of the call.
   */
  async results(stores: ReportStore[], days: number, amounts: boolean, clock = new Date(), unitOfAll?: 'IRT' | 'IRR') {
    const since = new Date(clock.getTime() - days * 86_400_000).toISOString();
    interface Contact { store: string; person: string; source: Source; by: string; at: number; won?: { at: number; name: string; mobile: string; money: Money } }
    const contacts: Contact[] = [];
    const names = new Map<string, string>(stores.map((s) => [s.id, s.name ?? '']));

    for (const store of stores) {
      const { shown, rate } = units(store, unitOfAll);
      const marks = (await this.db.execute<{ person: string; at: string; source: Source; by: string }>(sql`
        select f.person, f.at, f.source, coalesce(u.name, '') as by from followups f left join users u on u.id = f.user_id
        where f.store_id = ${store.id} and f.at >= ${since} order by f.at`)).rows;
      if (!marks.length) continue;
      const sales = store.saleStatuses.filter((s) => s !== 'refunded');
      if (!sales.length) continue;
      const [accounts, purchases] = await Promise.all([
        this.db.execute<{ key: string; mobile: string }>(sql`
          select distinct customer_key as key, customer->>'mobile' as mobile from orders
          where store_id = ${store.id} and not deleted and customer is not null and customer_key <> ''`),
        this.db.execute<{ key: string; mobile: string; name: string; at: string; total: string }>(sql`
          select o.customer_key as key, coalesce(o.customer->>'mobile', '') as mobile, coalesce(o.customer->>'name', '') as name,
            coalesce(o.paid_at, o.created_at) as at,
            (o.total - coalesce((select sum(r.total) from refunds r where r.store_id = o.store_id and r.order_id = o.order_id), 0)) * ${rate} as total
          from orders o
          where o.store_id = ${store.id} and not o.deleted and o.status in (${sql.join(sales.map((s) => sql`${s}`), sql`, `)})
            and coalesce(o.paid_at, o.created_at) >= ${since}
          order by at`),
      ]);
      // Someone may buy under the same account with another phone.
      const keys = new Map<string, Set<string>>();
      for (const a of accounts.rows) {
        const digits = phoneDigits(a.mobile ?? '');
        if (digits.length >= 7) keys.set(digits, (keys.get(digits) ?? new Set()).add(a.key));
      }
      const bought = purchases.rows.map((p) => ({ ...p, digits: phoneDigits(p.mobile), time: +new Date(p.at) }));
      const credited = new Set<(typeof bought)[number]>();
      marks.forEach((mark, i) => {
        const at = +new Date(mark.at);
        const next = marks.slice(i + 1).find((m) => m.person === mark.person);
        const until = Math.min(at + WON_WITHIN, next ? +new Date(next.at) : Infinity);
        const theirs = keys.get(mark.person);
        const purchase = bought.find((p) => p.time > at && p.time <= until && !credited.has(p)
          && (p.digits === mark.person || !!theirs?.has(p.key)));
        if (purchase) credited.add(purchase);
        contacts.push({
          store: store.id, person: mark.person, source: mark.source, by: mark.by, at,
          won: purchase && { at: purchase.time, name: purchase.name, mobile: purchase.mobile, money: { amount: Number(purchase.total), currency: shown } },
        });
      });
    }

    const count = (list: Contact[]) => {
      const who = (c: Contact) => `${c.store}:${c.person}`;
      const money = new Map<string, number>();
      for (const c of list) if (c.won) money.set(c.won.money.currency, (money.get(c.won.money.currency) ?? 0) + c.won.money.amount);
      return {
        people: new Set(list.map(who)).size,
        bought: new Set(list.filter((c) => c.won).map(who)).size,
        money: amounts ? [...money].map(([currency, amount]) => ({ amount, currency })) : undefined,
      };
    };
    const grouped = <K extends string>(of: (c: Contact) => K) =>
      [...new Set(contacts.map(of))].map((key) => ({ key, ...count(contacts.filter((c) => of(c) === key)) }));
    const buyers = new Set(contacts.filter((c) => c.won).map((c) => `${c.store}:${c.person}`));
    return {
      days, within: WON_WITHIN / 86_400_000,
      ...count(contacts),
      /** Not bought yet, and still within the time in which a purchase would count. */
      open: new Set(contacts.filter((c) => clock.getTime() - c.at < WON_WITHIN && !buyers.has(`${c.store}:${c.person}`))
        .map((c) => `${c.store}:${c.person}`)).size,
      sources: grouped((c) => c.source),
      users: grouped((c) => c.by),
      wins: contacts.flatMap((c) => (c.won ? [{
        store: c.store, storeName: names.get(c.store)!, person: c.person, name: c.won.name, mobile: c.won.mobile,
        source: c.source, by: c.by, contacted: new Date(c.at).toISOString(), bought: new Date(c.won.at).toISOString(),
        money: amounts ? c.won.money : undefined,
      }] : [])).sort((a, b) => b.bought.localeCompare(a.bought)),
    };
  }

  async mark(storeId: string, person: string, userId: string, note: string, at = new Date(), source: Source = 'order') {
    await this.db.insert(followups).values({ storeId, person, userId, note, at, source })
      .onConflictDoNothing();
  }

  /** Takes back the latest contact; earlier ones happened. */
  async unmark(storeId: string, person: string) {
    await this.db.execute(sql`delete from followups where store_id = ${storeId} and person = ${person}
      and at = (select max(at) from followups where store_id = ${storeId} and person = ${person})`);
  }
}
