import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, lt, lte, sql } from 'drizzle-orm';
import webpush from 'web-push';
import { DB, type Db } from '../db/db.js';
import { cheques, orders as orderRows, pushKeys, pushSent, pushSubscriptions, stores, workspaces } from '../db/schema.js';
import { AlertService } from '../reports/alerts.service.js';
import { monthGoal } from '../reports/goal.js';
import { dayNumber, isoDay, MONTHS, toJalali } from '../reports/jalali.js';
import { ReportService } from '../reports/report.service.js';
import { localDate, localHour } from '../reports/timezone.js';
import { AccessService } from '../workspaces/access.js';
import { PUSH_KINDS, type PushKind } from './kinds.js';

/** Who push services know this server as; Apple refuses an address on localhost. */
const SUBJECT = 'https://github.com/Cipher-X-Coding/LetsVibe';
/** Phones are left alone at night. */
const WAKING: [number, number] = [9, 22];

export interface Message { title: string; body: string; url: string; tag: string; sound?: 'purchase' | 'system' }
type Subscription = typeof pushSubscriptions.$inferSelect;

@Injectable()
export class PushService {
  private readonly log = new Logger('Push');
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AlertService) private readonly alerts: AlertService,
    @Inject(ReportService) private readonly reports: ReportService,
  ) {}

  /** The server's own key pair, made the first time it is needed and kept in the database. */
  async keys() {
    let [found] = await this.db.select().from(pushKeys);
    if (!found) {
      await this.db.insert(pushKeys).values({ id: 1, ...webpush.generateVAPIDKeys() }).onConflictDoNothing();
      [found] = await this.db.select().from(pushKeys);
    }
    return found!;
  }

  /** Sends to the phone's push service; replaced in tests. */
  deliver = async (to: Subscription, message: Message) => {
    const { publicKey, privateKey } = await this.keys();
    await webpush.sendNotification({ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, JSON.stringify(message), {
      vapidDetails: { subject: SUBJECT, publicKey, privateKey }, TTL: 86_400, timeout: 10_000,
    });
  };

  /**
   * Tell devices about live orders which the plugin marked as changes rather
   * than history. No customer fields are read or put on the lock screen.
   */
  async purchase(storeId: string, orderIds: number[]) {
    if (!orderIds.length) return;
    const [store] = await this.db.select().from(stores).where(eq(stores.id, storeId));
    if (!store) return;
    const subscriptions = await this.db.select().from(pushSubscriptions)
      .where(eq(pushSubscriptions.workspaceId, store.workspaceId));
    if (!subscriptions.length) return;
    const found = await this.db.select({
      orderId: orderRows.orderId, number: orderRows.number, status: orderRows.status,
      total: orderRows.total, currency: orderRows.currency,
    }).from(orderRows).where(and(
      eq(orderRows.storeId, storeId), inArray(orderRows.orderId, [...new Set(orderIds)]), eq(orderRows.deleted, false),
    ));
    const sale = new Set(store.saleStatuses);
    const clock = new Date();
    await this.db.delete(pushSent).where(lt(pushSent.at, new Date(clock.getTime() - 45 * 86_400_000)));

    for (const sub of subscriptions) {
      if (!sub.kinds.includes('purchase')) continue;
      try {
        const [allowed, rights, visible] = await Promise.all([
          this.allowed(store.workspaceId, sub.userId), this.access.rights(store.workspaceId, sub.userId),
          this.access.visibleStores(store.workspaceId, sub.userId),
        ]);
        if (!allowed.includes('purchase') || !visible.some((s) => s.id === storeId)) continue;
        for (const order of found) {
          if (!sale.has(order.status)) continue;
          const key = `${store.workspaceId}:purchase:${store.id}:${order.orderId}`;
          // Claim first, so two simultaneous sync requests cannot both send.
          const claimed = await this.db.insert(pushSent).values({ endpoint: sub.endpoint, key, at: clock })
            .onConflictDoNothing().returning({ key: pushSent.key });
          if (!claimed.length) continue;
          const canLookup = rights.sections.includes('lookup');
          const amount = rights.hideAmounts ? '' : ` · ${Number(order.total).toLocaleString('fa-IR')} ${order.currency === 'IRR' ? 'ریال' : order.currency === 'IRT' ? 'تومان' : order.currency}`;
          const message: Message = {
            title: `سفارش تازه · ${store.name}`,
            body: canLookup ? `سفارش ${order.number} ثبت شد${amount}` : 'سفارش تازه ثبت شد',
            url: canLookup ? `/search/order/${store.id}/${order.orderId}` : '/',
            // The deduplication key stays per order, but an overview-only
            // recipient must not learn the order id through the notification tag.
            tag: canLookup ? `purchase:${store.id}:${order.orderId}` : `purchase:${store.id}`, sound: 'purchase',
          };
          try {
            await this.deliver(sub, message);
          } catch (error) {
            // A failed attempt may be retried; a dead browser subscription may not.
            await this.db.delete(pushSent).where(and(eq(pushSent.endpoint, sub.endpoint), eq(pushSent.key, key)));
            const status = (error as { statusCode?: number }).statusCode;
            if (status === 404 || status === 410) await this.drop(sub.endpoint, sub.workspaceId);
            else this.log.warn(`Could not notify purchase (${status ?? (error as Error).message})`);
          }
        }
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410 || error instanceof NotFoundException) await this.drop(sub.endpoint, sub.workspaceId);
        else this.log.warn(`Could not notify purchase (${status ?? (error as Error).message})`);
      }
    }
  }

  /** What the user may be told of in a workspace; as narrow as what they may see there. */
  async allowed(workspaceId: string, userId: string): Promise<PushKind[]> {
    const rights = await this.access.rights(workspaceId, userId);
    const has = (section: string) => rights.sections.includes(section);
    const [every, visible] = [
      await this.db.select({ id: stores.id }).from(stores).where(eq(stores.workspaceId, workspaceId)),
      await this.access.visibleStores(workspaceId, userId),
    ];
    const may: Record<PushKind, boolean> = {
      silent: has('overview'), quiet: has('overview'), goal: has('overview'),
      gateway: has('overview') && has('breakdown'), out: has('overview') && has('breakdown'),
      delayed: has('overview') && has('lookup'),
      cheque: has('profit') && !rights.hideAmounts && visible.length === every.length,
      purchase: has('overview'),
    };
    return (Object.keys(PUSH_KINDS) as PushKind[]).filter((k) => may[k]);
  }

  /** Everything worth telling this user now; each carries a key so it is told once. */
  private async news(workspaceId: string, userId: string, clock: Date) {
    const kinds = new Set(await this.allowed(workspaceId, userId));
    const ids = (await this.access.visibleStores(workspaceId, userId)).map((s) => s.id);
    if (!ids.length) return [];
    const list = await this.db.select().from(stores).where(inArray(stores.id, ids)).orderBy(stores.createdAt);
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
    const primary = list[0]!;
    const timezones = new Map(list.map((store) => [store.id, store.timezone]));
    const today = dayNumber(localDate(primary.timezone, clock));
    // Cheques and goals belong to the workspace, so they keep the primary
    // store's calendar. Store-specific alerts wait until that store wakes.
    const waking = (storeId = primary.id) => {
      const hour = localHour(timezones.get(storeId) ?? primary.timezone, clock);
      return hour >= WAKING[0] && hour < WAKING[1];
    };
    const found: (Message & { kind: PushKind })[] = [];
    const several = list.length > 1;

    if (kinds.has('silent') || kinds.has('quiet') || kinds.has('gateway') || kinds.has('out') || kinds.has('delayed')) {
      const { alerts } = await this.alerts.alerts(list, kinds.has('gateway'), clock, kinds.has('delayed'));
      for (const a of alerts) {
        const store = list.find((s) => s.id === a.store);
        if (!store || !waking(store.id)) continue;
        const [, type] = a.key.split(':');
        const kind = type === 'today' || type === 'yesterday' ? (a.level === 'good' ? undefined : 'quiet') : type as PushKind;
        if (!kind || !(kind in PUSH_KINDS)) continue;
        const alertToday = dayNumber(localDate(store.timezone, clock));
        found.push({ kind, title: several ? `${a.title} · ${a.storeName}` : a.title, body: a.detail, url: a.to, tag: `${a.key}:${kind === 'out' ? a.detail : alertToday}` });
      }
    }
    if (kinds.has('cheque') && waking()) {
      const due = await this.db.select().from(cheques)
        .where(and(eq(cheques.workspaceId, workspaceId), eq(cheques.status, 'pending'), lte(cheques.due, isoDay(today + 1))));
      // Long overdue ones are on the cash page; a phone need not be told of them again.
      for (const c of due.filter((x) => dayNumber(x.due) >= today - 1)) {
        const when = dayNumber(c.due) === today ? 'امروز' : dayNumber(c.due) > today ? 'فردا' : 'دیروز';
        found.push({
          kind: 'cheque', title: `سررسید چک ${when}`, url: '/cash', tag: `cheque:${c.id}:${c.due}`,
          body: `${c.direction === 'in' ? 'دریافتی از' : 'پرداختی به'} ${c.party} · ${Number(c.amount).toLocaleString('fa-IR')} ${c.currency === 'IRR' ? 'ریال' : 'تومان'}`,
        });
      }
    }
    if (kinds.has('goal') && waking()) {
      const goal = await monthGoal(this.reports, list, workspace!.displayUnit, clock);
      const reached = goal?.goals.find((g) => (g.key === 'store:amount' || g.key === 'store:quantity') && g.achieved >= g.target);
      if (reached) {
        const { year, month } = toJalali(today);
        const quantity = reached.metric === 'quantity';
        found.push({
          kind: 'goal',
          title: quantity ? `به هدف تعداد کالای ${MONTHS[month - 1]} رسیدید 🎉` : `به هدف فروش ${MONTHS[month - 1]} رسیدید 🎉`,
          body: quantity ? 'دست‌مریزاد! تعداد کالای فروخته‌شدهٔ این ماه از هدف گذشت.' : 'دست‌مریزاد! فروش این ماه از هدف گذشت.',
          url: '/', tag: quantity ? `goal:quantity:${year}-${month}` : `goal:${year}-${month}`,
        });
      }
    }
    return found;
  }

  private drop(endpoint: string, workspaceId: string) {
    return this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.workspaceId, workspaceId)));
  }

  /** Tells every subscribed phone what is new to it. */
  async tick(clock = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      await this.db.delete(pushSent).where(lt(pushSent.at, new Date(clock.getTime() - 45 * 86_400_000)));
      const known = new Map<string, Awaited<ReturnType<PushService['news']>>>();
      for (const sub of await this.db.select().from(pushSubscriptions)) {
        try {
          const who = `${sub.workspaceId}:${sub.userId}`;
          if (!known.has(who)) known.set(who, await this.news(sub.workspaceId, sub.userId, clock));
          for (const { kind, ...message } of known.get(who)!) {
            if (!sub.kinds.includes(kind)) continue;
            const key = `${sub.workspaceId}:${message.tag}`;
            const [sent] = await this.db.select().from(pushSent).where(and(eq(pushSent.endpoint, sub.endpoint), eq(pushSent.key, key)));
            if (sent) continue;
            await this.deliver(sub, message);
            await this.db.insert(pushSent).values({ endpoint: sub.endpoint, key, at: clock }).onConflictDoNothing();
          }
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          // The browser has let the subscription go, or the person has left the workspace.
          if (status === 404 || status === 410 || error instanceof NotFoundException) await this.drop(sub.endpoint, sub.workspaceId);
          else this.log.warn(`Could not notify (${status ?? (error as Error).message})`);
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** How many devices are waiting, so the scheduler can rest when there are none. */
  async any() {
    const { rows } = await this.db.execute<{ n: number }>(sql`select count(*)::int as n from push_subscriptions`);
    return rows[0]!.n > 0;
  }
}
