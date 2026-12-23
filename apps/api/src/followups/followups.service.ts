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
const UNFINISHED = ['failed', 'cancelled', 'pending'];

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
          from followups f left join users u on u.id = f.user_id where f.store_id = ${store.id}`),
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
        else if (!later) waiting.push(row);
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

  async mark(storeId: string, person: string, userId: string, note: string, at = new Date()) {
    await this.db.insert(followups).values({ storeId, person, userId, note, at })
      .onConflictDoUpdate({ target: [followups.storeId, followups.person], set: { userId, note, at } });
  }

  async unmark(storeId: string, person: string) {
    await this.db.execute(sql`delete from followups where store_id = ${storeId} and person = ${person}`);
  }
}
