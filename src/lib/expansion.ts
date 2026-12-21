import type { Order, Product } from './types';
import { isCountedRevenue } from './data';
import { pctChange, productRows } from './analytics';
import { num, compactToman, toFa } from './format';
import { jalaliToTs, toJalali, faMonthLabel } from './jalali';

export const orderCogs = (o: Order) => o.items.reduce((s, it) => s + it.unitCost * it.qty, 0);
export const orderGrossProfit = (o: Order) =>
  o.items.reduce((s, it) => s + (it.unitPrice - it.unitCost) * it.qty, 0) - o.discount;
export const countedRevenue = (orders: Order[]) =>
  orders.filter(isCountedRevenue).reduce((s, o) => s + o.total, 0);

/* ---------------- هدف فروش ماهانه ---------------- */
export interface MonthlyTarget {
  monthLabel: string;
  target: number;
  monthToDate: number;
  progressPct: number;
  elapsedDays: number;
  daysInMonth: number;
  remainingDays: number;
  expectedByNow: number;
  paceRatio: number; // ۱ = دقیقاً روی مسیر هدف
  requiredPerDay: number;
  isCustom: boolean;
}

const TARGET_KEY = 'letsvibe.target.v1';

export function loadTargetOverride(anchor: number): number | null {
  try {
    const raw = localStorage.getItem(TARGET_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { jy: number; jm: number; amount: number };
    const j = toJalali(anchor);
    return v.jy === j.jy && v.jm === j.jm && v.amount > 0 ? v.amount : null;
  } catch {
    return null;
  }
}

export function saveTargetOverride(anchor: number, amount: number) {
  try {
    const j = toJalali(anchor);
    localStorage.setItem(TARGET_KEY, JSON.stringify({ jy: j.jy, jm: j.jm, amount }));
  } catch { /* ignore */ }
}

export function monthlyTarget(all: Order[], anchor: number): MonthlyTarget {
  const j = toJalali(anchor);
  const start = jalaliToTs(j.jy, j.jm, 1);
  const next = j.jm === 12 ? jalaliToTs(j.jy + 1, 1, 1) : jalaliToTs(j.jy, j.jm + 1, 1);
  const prevStart = j.jm === 1 ? jalaliToTs(j.jy - 1, 12, 1) : jalaliToTs(j.jy, j.jm - 1, 1);
  const daysInMonth = Math.max(1, Math.round((next - start) / 86400000));
  const elapsedDays = Math.min(daysInMonth, Math.max(1, Math.floor((anchor - start) / 86400000) + 1));

  const monthToDate = countedRevenue(all.filter((o) => o.ts >= start && o.ts <= anchor));
  const prevMonth = countedRevenue(all.filter((o) => o.ts >= prevStart && o.ts < start));
  const override = loadTargetOverride(anchor);
  const base = prevMonth > 0 ? prevMonth * 1.1 : Math.max(monthToDate * 1.25, 50_000_000);
  const target = override ?? Math.round(base / 5_000_000) * 5_000_000;
  const expectedByNow = target * (elapsedDays / daysInMonth);
  const remaining = Math.max(0, target - monthToDate);
  const remainingDays = Math.max(0, daysInMonth - elapsedDays);

  return {
    monthLabel: faMonthLabel(start),
    target,
    monthToDate,
    progressPct: target ? (monthToDate / target) * 100 : 0,
    elapsedDays,
    daysInMonth,
    remainingDays,
    expectedByNow,
    paceRatio: expectedByNow ? monthToDate / expectedByNow : 0,
    requiredPerDay: remainingDays > 0 ? remaining / remainingDays : remaining,
    isCustom: override !== null,
  };
}

/* ---------------- هشدارهای هوشمند ---------------- */
export interface Alert {
  id: string;
  level: 'danger' | 'warn';
  title: string;
  detail: string;
}

const dayStart = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function buildAlerts(args: {
  cur: Order[]; prev: Order[]; all: Order[]; catalog: Product[]; days: number;
}): Alert[] {
  const { cur, prev, all, catalog, days } = args;
  const alerts: Alert[] = [];

  // فروش دیروز در برابر میانگین ۳۰ روز اخیر
  const countedAll = all.filter(isCountedRevenue);
  if (countedAll.length) {
    const byDay = new Map<number, number>();
    for (const o of countedAll) byDay.set(dayStart(o.ts), (byDay.get(dayStart(o.ts)) ?? 0) + o.total);
    const anchor = dayStart(Math.max(...countedAll.map((o) => o.ts)));
    const yesterday = anchor - 86400000;
    const baseVals: number[] = [];
    for (let i = 2; i <= 31; i++) baseVals.push(byDay.get(anchor - i * 86400000) ?? 0);
    const avg = baseVals.reduce((s, v) => s + v, 0) / baseVals.length;
    const yVal = byDay.get(yesterday) ?? 0;
    if (avg > 0) {
      const drop = ((yVal - avg) / avg) * 100;
      if (drop <= -30) {
        alerts.push({
          id: 'sales-drop', level: 'danger',
          title: `فروش دیروز ${toFa(Math.abs(Math.round(drop)))}٪ کمتر از میانگین ۳۰ روز اخیر بود`,
          detail: `دیروز ${compactToman(yVal)} تومان در برابر میانگین روزانه ${compactToman(avg)} تومان. کانال‌ها و محصولات دیروز را در بخش فروش بررسی کنید.`,
        });
      } else if (drop <= -15) {
        alerts.push({
          id: 'sales-drop-warn', level: 'warn',
          title: `فروش دیروز ${toFa(Math.abs(Math.round(drop)))}٪ پایین‌تر از میانگین ۳۰ روز اخیر بود`,
          detail: `دیروز ${compactToman(yVal)} تومان در برابر میانگین روزانه ${compactToman(avg)} تومان.`,
        });
      }
    }
  }

  // نرخ برگشتی دوره
  if (cur.length) {
    const refunded = cur.filter((o) => o.status === 'refunded');
    const rate = (refunded.length / cur.length) * 100;
    if (rate > 6) {
      alerts.push({
        id: 'refunds', level: 'danger',
        title: `نرخ برگشتی دوره ${toFa(rate.toFixed(1).replace('.', '٫'))}٪ است`,
        detail: `${num(refunded.length)} سفارش برگشت خورده (جمعاً ${compactToman(refunded.reduce((s, o) => s + o.total, 0))} تومان). کالاها و دلایل برگشت را بررسی کنید.`,
      });
    } else if (rate > 4) {
      alerts.push({
        id: 'refunds-warn', level: 'warn',
        title: `نرخ برگشتی دوره در حال بالا رفتن است (${toFa(rate.toFixed(1).replace('.', '٫'))}٪)`,
        detail: `${num(refunded.length)} سفارش برگشت خورده است. میانگین سالم زیر ۴٪ است.`,
      });
    }
  }

  // پرداخت‌های معلق
  const stuck = cur.filter((o) => o.status === 'pending' || o.status === 'on-hold');
  if (cur.length && stuck.length / cur.length > 0.1) {
    alerts.push({
      id: 'stuck-payments', level: 'warn',
      title: `${num(stuck.length)} سفارش در انتظار پرداخت یا بررسی مانده است`,
      detail: `ارزش این سفارش‌ها ${compactToman(stuck.reduce((s, o) => s + o.total, 0))} تومان است؛ بیشترشان با یک پیام یادآوری برمی‌گردند.`,
    });
  }

  // افت تعداد سفارش نسبت به دوره قبل
  const oDelta = pctChange(cur.filter(isCountedRevenue).length, prev.filter(isCountedRevenue).length);
  if (oDelta <= -15) {
    alerts.push({
      id: 'orders-drop', level: 'warn',
      title: `تعداد سفارش‌ها نسبت به دوره قبل ${toFa(Math.round(Math.abs(oDelta)))}٪ کمتر شده است`,
      detail: 'علت را به تفکیک کانال در بخش «پرسش از داده» بپرسید: «چرا فروش این دوره کم شد؟»',
    });
  }

  // موجودی بحرانی (پوشش کمتر از ۷ روز)
  const low = reorderPoints(cur, catalog, days).filter((r) => r.coverDays <= 7);
  if (low.length) {
    alerts.push({
      id: 'low-stock', level: 'danger',
      title: `${num(low.length)} کالا کمتر از ۷ روز موجودی دارند`,
      detail: `${low.slice(0, 3).map((r) => r.product.name).join('، ')}${low.length > 3 ? ' و…' : ''} — قبل از تمام‌شدن سفارش خرید ثبت کنید.`,
    });
  }

  // سرمایه خوابیده در کالای راکد
  const soldIds = new Set(productRows(cur, catalog).map((r) => r.product.id));
  const deadValue = catalog
    .filter((p) => p.stock < 900 && p.stock > 0 && !soldIds.has(p.id))
    .reduce((s, p) => s + p.stock * p.cost, 0);
  if (deadValue >= 300_000_000) {
    alerts.push({
      id: 'dead-stock', level: 'warn',
      title: `${compactToman(deadValue)} تومان سرمایه در کالای بدون فروش این دوره خوابیده است`,
      detail: 'فهرست کالای راکد را در «گزارش‌های جهانی ← موجودی» ببینید؛ حراج یا بنر صفحه اصلی برایشان جواب می‌دهد.',
    });
  }

  return alerts.sort((a, b) => (a.level === b.level ? 0 : a.level === 'danger' ? -1 : 1));
}

/* ---------------- تحلیل ABC محصولات ---------------- */
export type AbcClass = 'A' | 'B' | 'C';
export interface AbcRow {
  product: Product;
  qty: number;
  revenue: number;
  profit: number;
  cumShare: number;
  cls: AbcClass;
}

export function abcAnalysis(cur: Order[], catalog: Product[]) {
  const rows = productRows(cur, catalog).slice().sort((a, b) => b.profit - a.profit);
  const totalProfit = rows.reduce((s, r) => s + Math.max(0, r.profit), 0);
  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  let cum = 0;
  const out: AbcRow[] = rows.map((r) => {
    const before = totalProfit ? (cum / totalProfit) * 100 : 0;
    cum += Math.max(0, r.profit);
    const cumShare = totalProfit ? (cum / totalProfit) * 100 : 0;
    const cls: AbcClass = before < 80 ? 'A' : before < 95 ? 'B' : 'C';
    return { product: r.product, qty: r.qty, revenue: r.revenue, profit: r.profit, cumShare, cls };
  });
  const summary = (['A', 'B', 'C'] as AbcClass[]).map((cls) => {
    const members = out.filter((r) => r.cls === cls);
    return {
      cls,
      count: members.length,
      profitShare: totalProfit ? (members.reduce((s, r) => s + Math.max(0, r.profit), 0) / totalProfit) * 100 : 0,
      revenueShare: totalRevenue ? (members.reduce((s, r) => s + r.revenue, 0) / totalRevenue) * 100 : 0,
    };
  });
  return { rows: out, summary };
}

/* ---------------- نقطه سفارش مجدد ---------------- */
export interface ReorderRow {
  product: Product;
  stock: number;
  soldQty: number;
  coverDays: number;
  dailyRate: number;
  suggestQty: number;
  status: 'critical' | 'soon';
}

export function reorderPoints(cur: Order[], catalog: Product[], days: number): ReorderRow[] {
  const sold = new Map(productRows(cur, catalog).map((r) => [r.product.id, r.qty]));
  return catalog
    .filter((p) => p.stock < 900)
    .map((p) => {
      const qty = sold.get(p.id) ?? 0;
      const rate = days > 0 ? qty / days : 0;
      const coverDays = rate > 0 ? p.stock / rate : Infinity;
      return {
        product: p,
        stock: p.stock,
        soldQty: qty,
        coverDays,
        dailyRate: rate,
        suggestQty: Math.max(1, Math.ceil(rate * 30) - p.stock),
        status: (coverDays <= 7 ? 'critical' : 'soon') as 'critical' | 'soon',
      };
    })
    .filter((r) => r.soldQty > 0 && r.coverDays <= 30)
    .sort((a, b) => a.coverDays - b.coverDays)
    .slice(0, 20);
}

/* ---------------- تحلیل سبد خرید ---------------- */
export interface BasketPair {
  aName: string;
  bName: string;
  cooc: number;
  lift: number;
  confidence: number;
}

export function basketPairs(all: Order[], catalog: Product[]): BasketPair[] {
  const counted = all.filter(isCountedRevenue);
  const total = counted.length;
  if (!total) return [];
  const nameOf = new Map(catalog.map((p) => [p.id, p.name]));
  const support = new Map<number, number>();
  const pairs = new Map<string, { a: number; b: number; n: number }>();
  for (const o of counted) {
    const ids = [...new Set(o.items.map((it) => it.productId))];
    for (const id of ids) support.set(id, (support.get(id) ?? 0) + 1);
    for (let i = 0; i < ids.length; i++) {
      for (let k = i + 1; k < ids.length; k++) {
        const a = Math.min(ids[i], ids[k]);
        const b = Math.max(ids[i], ids[k]);
        const key = `${a}|${b}`;
        const e = pairs.get(key) ?? { a, b, n: 0 };
        e.n++;
        pairs.set(key, e);
      }
    }
  }
  return [...pairs.values()]
    .filter((p) => p.n >= 15)
    .map((p) => {
      const sa = support.get(p.a) ?? 0;
      const sb = support.get(p.b) ?? 0;
      const confidence = sa ? p.n / sa : 0;
      const lift = sb ? confidence / (sb / total) : 0;
      return {
        aName: nameOf.get(p.a) ?? `#${p.a}`,
        bName: nameOf.get(p.b) ?? `#${p.b}`,
        cooc: p.n,
        lift,
        confidence: confidence * 100,
      };
    })
    .filter((p) => p.lift > 1.15)
    .sort((x, y) => y.lift * Math.log(y.cooc) - x.lift * Math.log(x.cooc))
    .slice(0, 12);
}

/* ---------------- اثربخشی کوپن‌ها ---------------- */
export interface CouponRow {
  code: string;
  uses: number;
  revenue: number;
  discount: number;
  profit: number;
  avgBasket: number;
}

export function couponStats(cur: Order[]) {
  const counted = cur.filter(isCountedRevenue);
  const withCoupon = counted.filter((o) => o.coupon);
  const without = counted.filter((o) => !o.coupon);
  const map = new Map<string, CouponRow>();
  for (const o of withCoupon) {
    const e = map.get(o.coupon!) ?? { code: o.coupon!, uses: 0, revenue: 0, discount: 0, profit: 0, avgBasket: 0 };
    e.uses++;
    e.revenue += o.total;
    e.discount += o.discount;
    e.profit += orderGrossProfit(o);
    map.set(o.coupon!, e);
  }
  const rows = [...map.values()].map((r) => ({ ...r, avgBasket: r.uses ? r.revenue / r.uses : 0 }));
  rows.sort((a, b) => b.revenue - a.revenue);
  return {
    rows,
    totalUses: withCoupon.length,
    totalDiscount: withCoupon.reduce((s, o) => s + o.discount, 0),
    baselineAvgBasket: without.length ? without.reduce((s, o) => s + o.total, 0) / without.length : 0,
    withCouponShare: counted.length ? (withCoupon.length / counted.length) * 100 : 0,
  };
}

/* ---------------- تجمیع مشتریان (برای CLV/CAC) ---------------- */
export function customerAggregates(all: Order[], from: number, to: number) {
  const counted = all.filter(isCountedRevenue);
  const map = new Map<number, { spent: number; profit: number; orders: number; first: number }>();
  for (const o of counted) {
    const e = map.get(o.customerId) ?? { spent: 0, profit: 0, orders: 0, first: o.ts };
    e.spent += o.total;
    e.profit += orderGrossProfit(o);
    e.orders++;
    e.first = Math.min(e.first, o.ts);
    map.set(o.customerId, e);
  }
  const list = [...map.values()];
  const n = list.length || 1;
  return {
    count: list.length,
    avgSpent: list.reduce((s, c) => s + c.spent, 0) / n,
    avgProfit: list.reduce((s, c) => s + c.profit, 0) / n,
    avgOrders: list.reduce((s, c) => s + c.orders, 0) / n,
    repeatRate: list.length ? (list.filter((c) => c.orders >= 2).length / list.length) * 100 : 0,
    newInPeriod: list.filter((c) => c.first >= from && c.first < to).length,
  };
}

/* ---------------- پروفایل ۳۶۰ مشتری ---------------- */
export type SegKey = 'champions' | 'loyal' | 'atRisk' | 'new' | 'coldOne';
export const SEG_LABELS: Record<SegKey, string> = {
  champions: 'قهرمان', loyal: 'وفادار', atRisk: 'در معرض ریزش', new: 'تازه‌وارد', coldOne: 'یک‌بارخرید سرد',
};

export interface CustomerProfile {
  id: number;
  name: string;
  province: string;
  ordersCount: number;
  totalSpent: number;
  totalProfit: number;
  avgBasket: number;
  firstTs: number;
  lastTs: number;
  recencyDays: number;
  seg: SegKey;
  topCategory: string;
  topChannel: string;
  topPayment: string;
  monthly: { label: string; amount: number }[];
  frequentItems: { name: string; qty: number }[];
  lastOrders: { id: string; ts: number; total: number; status: string; items: number }[];
}

export function customerProfile(customerId: number, all: Order[]): CustomerProfile | null {
  const countedAll = all.filter(isCountedRevenue);
  const mine = countedAll.filter((o) => o.customerId === customerId).sort((a, b) => a.ts - b.ts);
  if (!mine.length) return null;
  const refTs = countedAll.length ? Math.max(...countedAll.map((o) => o.ts)) : toTsFallback(all);
  const totalSpent = mine.reduce((s, o) => s + o.total, 0);
  const totalProfit = mine.reduce((s, o) => s + orderGrossProfit(o), 0);
  const lastTs = mine[mine.length - 1].ts;
  const recencyDays = Math.round((refTs - lastTs) / 86400000);
  const seg: SegKey =
    mine.length >= 4 ? 'champions'
    : mine.length >= 2 && recencyDays > 60 ? 'atRisk'
    : mine.length >= 2 ? 'loyal'
    : recencyDays <= 45 ? 'new' : 'coldOne';

  const byCat = new Map<string, number>();
  const byChan = new Map<string, number>();
  const byPay = new Map<string, number>();
  const byItem = new Map<string, number>();
  for (const o of mine) {
    byChan.set(o.channel, (byChan.get(o.channel) ?? 0) + 1);
    byPay.set(o.payment, (byPay.get(o.payment) ?? 0) + 1);
    for (const it of o.items) {
      byCat.set(it.category, (byCat.get(it.category) ?? 0) + it.unitPrice * it.qty);
      byItem.set(it.name, (byItem.get(it.name) ?? 0) + it.qty);
    }
  }
  const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '—';

  const monthKey = (ts: number) => { const j = toJalali(ts); return j.jy * 12 + j.jm; };
  const lastKey = monthKey(refTs);
  const monthly: { label: string; amount: number }[] = [];
  for (let k = 11; k >= 0; k--) {
    const key = lastKey - k;
    const jy = Math.floor((key - 1) / 12);
    const jm = key - jy * 12;
    const mStart = jalaliToTs(jy, jm, 1);
    const amount = mine.filter((o) => monthKey(o.ts) === key).reduce((s, o) => s + o.total, 0);
    monthly.push({ label: faMonthLabel(mStart), amount });
  }

  return {
    id: customerId,
    name: mine[0].customerName,
    province: mine[0].province,
    ordersCount: mine.length,
    totalSpent,
    totalProfit,
    avgBasket: totalSpent / mine.length,
    firstTs: mine[0].ts,
    lastTs,
    recencyDays,
    seg,
    topCategory: top(byCat),
    topChannel: top(byChan),
    topPayment: top(byPay),
    monthly,
    frequentItems: [...byItem.entries()].map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty).slice(0, 5),
    lastOrders: mine.slice(-5).reverse().map((o) => ({
      id: o.id, ts: o.ts, total: o.total, status: o.status, items: o.items.reduce((s, it) => s + it.qty, 0),
    })),
  };
}

function toTsFallback(all: Order[]): number {
  return all.length ? Math.max(...all.map((o) => o.ts)) : Date.now();
}

/* ---------------- سود به تفکیک کانال ---------------- */
export function channelProfit(cur: Order[]) {
  const counted = cur.filter(isCountedRevenue);
  const map = new Map<string, { orders: number; revenue: number; profit: number }>();
  for (const o of counted) {
    const e = map.get(o.channel) ?? { orders: 0, revenue: 0, profit: 0 };
    e.orders++;
    e.revenue += o.total;
    e.profit += orderGrossProfit(o);
    map.set(o.channel, e);
  }
  return [...map.entries()].map(([channel, e]) => ({
    channel,
    ...e,
    avgProfit: e.orders ? e.profit / e.orders : 0,
  })).sort((a, b) => b.profit - a.profit);
}
