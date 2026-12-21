import type { Order, Product } from './types';
import { isCountedRevenue } from './data';
import { weekdayName, faDate } from './jalali';
import { compactToman } from './format';

export interface Summary {
  revenue: number; // فروش خالص شمارش‌شده (تکمیل+پردازش)
  gross: number; // ناخالص قبل از تخفیف
  orders: number; // سفارش‌های شمارش‌شده
  allOrders: number;
  itemsSold: number;
  aov: number; // میانگین مبلغ سفارش
  discount: number;
  shipping: number;
  refundedAmount: number;
  refundedCount: number;
  cancelledCount: number;
  profit: number;
  marginRate: number;
  newCustomers: number;
  returningOrders: number;
  uniqueCustomers: number;
  repeatRate: number; // درصد سفارش مشتری بازگشتی
}

export function summarize(orders: Order[]): Summary {
  const counted = orders.filter(isCountedRevenue);
  const refunded = orders.filter((o) => o.status === 'refunded');
  const revenue = counted.reduce((s, o) => s + o.total, 0);
  const gross = counted.reduce((s, o) => s + o.subtotal, 0);
  const cost = counted.reduce(
    (s, o) => s + o.items.reduce((cs, it) => cs + it.unitCost * it.qty, 0),
    0,
  );
  // سود ناخالص = (قیمت فروش − بهای تمام‌شده) اقلام، منهای تخفیف اعطایی
  const realProfit =
    counted.reduce(
      (s, o) => s + o.items.reduce((cs, it) => cs + (it.unitPrice - it.unitCost) * it.qty, 0),
      0,
    ) - counted.reduce((s, o) => s + o.discount, 0);
  void cost;
  const unique = new Set(counted.map((o) => o.customerId));
  const returning = counted.filter((o) => o.customerType === 'returning');
  return {
    revenue,
    gross,
    orders: counted.length,
    allOrders: orders.length,
    itemsSold: counted.reduce((s, o) => s + o.items.reduce((cs, it) => cs + it.qty, 0), 0),
    aov: counted.length ? revenue / counted.length : 0,
    discount: counted.reduce((s, o) => s + o.discount, 0),
    shipping: counted.reduce((s, o) => s + o.shipping, 0),
    refundedAmount: refunded.reduce((s, o) => s + o.total, 0),
    refundedCount: refunded.length,
    cancelledCount: orders.filter((o) => o.status === 'cancelled').length,
    profit: realProfit,
    marginRate: gross ? (realProfit / Math.max(1, revenue)) * 100 : 0,
    newCustomers: counted.filter((o) => o.customerType === 'new').length,
    returningOrders: returning.length,
    uniqueCustomers: unique.size,
    repeatRate: counted.length ? (returning.length / counted.length) * 100 : 0,
  };
}

export const pctChange = (cur: number, prev: number) =>
  prev === 0 ? (cur > 0 ? 100 : 0) : ((cur - prev) / prev) * 100;

export interface TimePoint {
  ts: number;
  label: string;
  revenue: number;
  orders: number;
  prevRevenue?: number;
  prevOrders?: number;
}

export function timeSeries(
  cur: Order[],
  prev: Order[],
  from: number,
  to: number,
  granularity: 'day' | 'week' | 'month',
): TimePoint[] {
  const span = to - from;
  const bucketMs =
    granularity === 'day' ? 86400000 : granularity === 'week' ? 7 * 86400000 : 30 * 86400000;
  const count = Math.max(1, Math.min(120, Math.ceil(span / bucketMs)));
  const points: TimePoint[] = [];
  const prevSpan = span;
  for (let i = 0; i < count; i++) {
    const bFrom = from + i * bucketMs;
    const bTo = Math.min(to, bFrom + bucketMs);
    const inBucket = (o: Order) => isCountedRevenue(o) && o.ts >= bFrom && o.ts < bTo;
    const pFrom = bFrom - prevSpan;
    const pTo = bTo - prevSpan;
    const inPrev = (o: Order) => isCountedRevenue(o) && o.ts >= pFrom && o.ts < pTo;
    const label =
      granularity === 'month'
        ? faDate(bFrom, { short: true })
        : granularity === 'week'
          ? `هفتهٔ ${points.length + 1}`
          : faDate(bFrom, { short: true });
    points.push({
      ts: bFrom,
      label,
      revenue: cur.filter(inBucket).reduce((s, o) => s + o.total, 0),
      orders: cur.filter(inBucket).length,
      prevRevenue: prev.filter(inPrev).reduce((s, o) => s + o.total, 0),
      prevOrders: prev.filter(inPrev).length,
    });
  }
  return points;
}

export interface Slice {
  name: string;
  value: number;
  share: number;
  count?: number;
}

export function groupBy(orders: Order[], key: (o: Order) => string): Slice[] {
  const map = new Map<string, { value: number; count: number }>();
  for (const o of orders.filter(isCountedRevenue)) {
    const k = key(o);
    const e = map.get(k) ?? { value: 0, count: 0 };
    e.value += o.total;
    e.count++;
    map.set(k, e);
  }
  const total = [...map.values()].reduce((s, e) => s + e.value, 0);
  return [...map.entries()]
    .map(([name, e]) => ({ name, value: e.value, count: e.count, share: total ? (e.value / total) * 100 : 0 }))
    .sort((a, b) => b.value - a.value);
}

export function byCategory(orders: Order[]): Slice[] {
  const map = new Map<string, number>();
  for (const o of orders.filter(isCountedRevenue))
    for (const it of o.items) map.set(it.category, (map.get(it.category) ?? 0) + it.unitPrice * it.qty - (o.discount ? (it.unitPrice * it.qty / Math.max(1, o.subtotal)) * o.discount : 0));
  const total = [...map.values()].reduce((s, v) => s + v, 0);
  return [...map.entries()]
    .map(([name, value]) => ({ name, value, share: total ? (value / total) * 100 : 0 }))
    .sort((a, b) => b.value - a.value);
}

export interface ProductRow {
  product: Product;
  qty: number;
  revenue: number;
  profit: number;
  marginRate: number;
  orders: number;
}

export function productRows(orders: Order[], catalog: Product[]): ProductRow[] {
  const map = new Map<number, { qty: number; revenue: number; orders: Set<string> }>();
  for (const o of orders.filter(isCountedRevenue)) {
    for (const it of o.items) {
      const e = map.get(it.productId) ?? { qty: 0, revenue: 0, orders: new Set() };
      e.qty += it.qty;
      e.revenue += it.unitPrice * it.qty;
      e.orders.add(o.id);
      map.set(it.productId, e);
    }
  }
  const byId = new Map(catalog.map((p) => [p.id, p]));
  return [...map.entries()]
    .map(([id, e]) => {
      const p = byId.get(id);
      if (!p) return null;
      const profit = e.revenue - p.cost * e.qty;
      return {
        product: p,
        qty: e.qty,
        revenue: e.revenue,
        profit,
        marginRate: e.revenue ? (profit / e.revenue) * 100 : 0,
        orders: e.orders.size,
      } as ProductRow;
    })
    .filter(Boolean)
    .sort((a, b) => (b as ProductRow).revenue - (a as ProductRow).revenue) as ProductRow[];
}

export function hourlyPattern(orders: Order[]): { hour: number; orders: number; revenue: number }[] {
  const out = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, revenue: 0 }));
  for (const o of orders.filter(isCountedRevenue)) {
    const h = new Date(o.ts).getHours();
    out[h].orders++;
    out[h].revenue += o.total;
  }
  return out;
}

export function weekdayPattern(orders: Order[]) {
  const order = [6, 0, 1, 2, 3, 4, 5]; // شنبه=۶ ... جمعه=۵ (getDay: شنبه 6)
  const map = new Map<number, { revenue: number; orders: number }>();
  for (const o of orders.filter(isCountedRevenue)) {
    const d = new Date(o.ts).getDay();
    const e = map.get(d) ?? { revenue: 0, orders: 0 };
    e.revenue += o.total; e.orders++;
    map.set(d, e);
  }
  return order.map((d) => ({
    name: weekdayName(new Date(2026, 0, 4 + d).getTime()),
    revenue: map.get(d)?.revenue ?? 0,
    orders: map.get(d)?.orders ?? 0,
  }));
}

export interface CustomerRow {
  id: number;
  name: string;
  province: string;
  orders: number;
  spent: number;
  lastTs: number;
  type: 'new' | 'returning';
}

export function topCustomers(orders: Order[]): CustomerRow[] {
  const map = new Map<number, CustomerRow & { cities: Set<string> }>();
  for (const o of orders.filter(isCountedRevenue)) {
    const e = map.get(o.customerId) ?? {
      id: o.customerId, name: o.customerName, province: o.province,
      orders: 0, spent: 0, lastTs: 0, type: o.customerType, cities: new Set<string>(),
    };
    e.orders++; e.spent += o.total;
    if (o.ts > e.lastTs) e.lastTs = o.ts;
    if (e.orders > 1) e.type = 'returning';
    map.set(o.customerId, e);
  }
  return [...map.values()].sort((a, b) => b.spent - a.spent).slice(0, 50);
}

export interface Insight {
  tone: 'positive' | 'warning' | 'info';
  title: string;
  body: string;
  metric?: string;
}

export function buildInsights(cur: Order[], prev: Order[], curS: Summary, prevS: Summary): Insight[] {
  const out: Insight[] = [];
  const revDelta = pctChange(curS.revenue, prevS.revenue);

  // بهترین روز هفته
  const wd = weekdayPattern(cur);
  const best = [...wd].sort((a, b) => b.revenue - a.revenue)[0];
  const worst = [...wd].sort((a, b) => a.revenue - b.revenue)[0];
  if (best && curS.orders > 20) {
    out.push({
      tone: 'info',
      title: `${best.name}‌ها پرفروش‌ترین روز هفته‌اند`,
      body: `بیشترین فروش این دوره در روز ${best.name} ثبت شده (${compactToman(best.revenue)} تومان و ${best.orders} سفارش) و ${worst.name}‌ها کم‌فروش‌ترینند (${compactToman(worst.revenue)} تومان). برای ${worst.name} یک کد تخفیف همان روز می‌تواند افت را جبران کند.`,
      metric: `${best.name}: ${best.orders} سفارش`,
    });
  }

  // رشد/افت دسته‌ها
  const cats = byCategory(cur);
  const prevCats = new Map(byCategory(prev).map((c) => [c.name, c.value]));
  let bestCat: { name: string; d: number } | null = null;
  let worstCat: { name: string; d: number } | null = null;
  for (const c of cats) {
    const p = prevCats.get(c.name) ?? 0;
    if (!p) continue;
    const d = pctChange(c.value, p);
    if (!bestCat || d > bestCat.d) bestCat = { name: c.name, d };
    if (!worstCat || d < worstCat.d) worstCat = { name: c.name, d };
  }
  if (bestCat && bestCat.d > 8) {
    out.push({
      tone: 'positive',
      title: `رشد ${bestCat.name}`,
      body: `فروش دستهٔ «${bestCat.name}» نسبت به دورهٔ قبل ${Math.abs(Math.round(bestCat.d))}٪ رشد کرده و حالا ${cats.find((c) => c.name === bestCat.name)?.share.toFixed(0)}٪ از فروش را تشکیل می‌دهد. پرفروش‌ترین قلم این دوره را در همین دسته بررسی کنید و موجودی‌اش را نگه دارید.`,
      metric: `${bestCat.d > 0 ? '+' : ''}${bestCat.d.toFixed(1)}٪`,
    });
  }
  if (worstCat && worstCat.d < -10) {
    out.push({
      tone: 'warning',
      title: `افت فروش «${worstCat.name}»`,
      body: `دستهٔ «${worstCat.name}» نسبت به دورهٔ قبل ${Math.abs(Math.round(worstCat.d))}٪ افت داشته است. قیمت رقبا و موجودی محصولات این دسته را بازبینی کنید.`,
      metric: `${worstCat.d.toFixed(1)}٪`,
    });
  }

  // کانال موبایل
  const ch = groupBy(cur, (o) => o.channel);
  const mobile = ch.find((c) => c.name === 'وب‌سایت موبایل');
  if (mobile && mobile.share > 40) {
    out.push({
      tone: 'info',
      title: 'موبایل، کانال اصلی فروش است',
      body: `حدود ${mobile.share.toFixed(0)}٪ از فروش از وب‌سایت موبایل می‌آید. سرعت لود صفحات محصول روی موبایل مستقیماً روی نرخ تبدیل اثر می‌گذارد.`,
      metric: `${mobile.share.toFixed(0)}٪ از فروش`,
    });
  }

  // نرخ بازگشت و استرداد
  const refundRate = curS.allOrders ? (curS.refundedCount / curS.allOrders) * 100 : 0;
  if (refundRate > 3.5) {
    out.push({
      tone: 'warning',
      title: 'نرخ مرجوعی بالاتر از میانگین است',
      body: `${refundRate.toFixed(1)}٪ از سفارش‌های این دوره مرجوع شده‌اند. بیشترین مرجوعی‌ها معمولاً از اختلاف سایز/رنگ یا مغایرت عکس محصول با کالای واقعی است؛ توضیحات و جدول سایزبندی را دقیق‌تر کنید.`,
      metric: `${refundRate.toFixed(1)}٪ مرجوعی`,
    });
  } else if (curS.allOrders > 0) {
    out.push({
      tone: 'positive',
      title: 'نرخ مرجوعی تحت کنترل است',
      body: `فقط ${refundRate.toFixed(1)}٪ از سفارش‌ها مرجوع شده‌اند که برای فروشگاه آنلاین عدد سالمی است.`,
      metric: `${refundRate.toFixed(1)}٪ مرجوعی`,
    });
  }

  // مشتری بازگشتی
  if (curS.repeatRate > 0) {
    const tone = curS.repeatRate >= 30 ? 'positive' : 'info';
    out.push({
      tone,
      title: curS.repeatRate >= 30 ? 'وفاداری مشتریان در حال رشد است' : 'جای رشد در مشتری بازگشتی وجود دارد',
      body: `${curS.repeatRate.toFixed(0)}٪ از سفارش‌های این دوره توسط مشتریان بازگشتی ثبت شده‌اند. باشگاه مشتریان و پیامک «خرید مجدد» می‌تواند این نسبت را بالا ببرد.`,
      metric: `${curS.repeatRate.toFixed(0)}٪ بازگشتی`,
    });
  }

  // میانگین مبلغ سفارش
  const aovDelta = pctChange(curS.aov, prevS.aov);
  if (Math.abs(aovDelta) > 5 && prevS.aov > 0) {
    out.push({
      tone: aovDelta > 0 ? 'positive' : 'warning',
      title: aovDelta > 0 ? 'میانگین مبلغ سفارش بالا رفته' : 'میانگین مبلغ سفارش افت کرده',
      body: `میانگین مبلغ هر سفارش نسبت به دورهٔ قبل ${Math.abs(aovDelta).toFixed(1)}٪ ${aovDelta > 0 ? 'افزایش' : 'کاهش'} یافته است. ${aovDelta > 0 ? 'بسته‌های ترکیبی و آستانهٔ ارسال رایگان مؤثر بوده‌اند.' : 'پیشنهاد مکمل (خریدهای همراه) در صفحه سبد خرید را تقویت کنید.'}`,
      metric: `${aovDelta > 0 ? '+' : ''}${aovDelta.toFixed(1)}٪`,
    });
  }

  if (revDelta > 15) {
    out.unshift({
      tone: 'positive',
      title: 'رشد معنادار فروش نسبت به دوره قبل',
      body: `فروش این دوره ${revDelta.toFixed(1)}٪ بیشتر از دورهٔ مشابه قبل است؛ هم‌زمان تعداد سفارش‌ها ${pctChange(curS.orders, prevS.orders).toFixed(1)}٪ تغییر کرده. علت رشد (کمپین، فصل یا محصول جدید) را در گزارش فروش بررسی کنید.`,
      metric: `+${revDelta.toFixed(1)}٪ فروش`,
    });
  }

  return out.slice(0, 6);
}
