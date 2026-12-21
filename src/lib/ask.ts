import type { Order, Product } from './types';
import { isCountedRevenue } from './data';
import { pctChange, productRows } from './analytics';
import { num, compactToman, toFa } from './format';
import { faShortDate } from './jalali';
import {
  orderCogs, orderGrossProfit, countedRevenue, couponStats, customerAggregates, reorderPoints,
} from './expansion';

export interface AskAnswer {
  title: string;
  paragraphs: string[];
  table?: { head: string[]; rows: string[][] };
}

export interface AskCtx {
  cur: Order[];
  prev: Order[];
  all: Order[];
  catalog: Product[];
  from: number;
  to: number;
  days: number;
}

const faPct = (n: number) => `${toFa(n.toFixed(1).replace('.', '٫'))}٪`;
const faSigned = (n: number) => `${n > 0 ? '+' : n < -0.05 ? '−' : ''}${faPct(Math.abs(n))}`;
const money = (n: number) => `${compactToman(n)} تومان`;

function channelBreakdown(cur: Order[], prev: Order[]) {
  const by = (list: Order[]) => {
    const m = new Map<string, number>();
    for (const o of list.filter(isCountedRevenue)) m.set(o.channel, (m.get(o.channel) ?? 0) + o.total);
    return m;
  };
  const c = by(cur);
  const p = by(prev);
  const channels = [...new Set([...c.keys(), ...p.keys()])];
  return channels
    .map((ch) => ({ ch, cur: c.get(ch) ?? 0, prev: p.get(ch) ?? 0 }))
    .sort((a, b) => Math.abs(b.cur - b.prev) - Math.abs(a.cur - a.prev));
}

export function answerQuestion(raw: string, ctx: AskCtx): AskAnswer {
  const q = raw.trim();
  const { cur, prev, all, catalog, from, to, days } = ctx;
  const counted = cur.filter(isCountedRevenue);
  const before = prev.filter(isCountedRevenue);

  /* چرا فروش کم/زیاد شد؟ */
  if (/چرا/.test(q) && /(فروش|درآمد)/.test(q)) {
    const curRev = countedRevenue(cur);
    const prevRev = countedRevenue(prev);
    const d = pctChange(curRev, prevRev);
    const ch = channelBreakdown(cur, prev);
    const topCh = ch[0];
    const paragraphs: string[] = [];
    if (Math.abs(d) < 3) {
      paragraphs.push(`فروش این دوره تقریباً ثابت مانده: ${money(curRev)} در برابر ${money(prevRev)} دوره قبل (${faSigned(d)}).`);
    } else if (d < 0) {
      paragraphs.push(`فروش این دوره ${money(curRev)} بود؛ یعنی ${faPct(Math.abs(d))} کمتر از دوره قبل (${money(prevRev)}).`);
    } else {
      paragraphs.push(`فروش این دوره ${money(curRev)} بود؛ یعنی ${faPct(d)} بیشتر از دوره قبل (${money(prevRev)}).`);
    }
    if (topCh && Math.abs(topCh.cur - topCh.prev) > 0) {
      const dir = topCh.cur >= topCh.prev ? 'افزوده' : 'کم کرده';
      paragraphs.push(`بزرگ‌ترین اثر از کانال «${topCh.ch}» بود: ${money(Math.abs(topCh.cur - topCh.prev))} ${dir} (از ${money(topCh.prev)} به ${money(topCh.cur)}).`);
    }
    const curDisc = counted.reduce((s, o) => s + o.discount, 0);
    const prevDisc = before.reduce((s, o) => s + o.discount, 0);
    if (Math.abs(curDisc - prevDisc) > curRev * 0.02) {
      paragraphs.push(prevDisc > curDisc
        ? 'تخفیف اعطایی این دوره کمتر از دوره قبل بود که خودبه‌خود بخشی از افت عددی فروش را توضیح می‌دهد.'
        : 'تخفیف اعطایی این دوره بیشتر از دوره قبل شد؛ اگر مبلغ تخفیف را کم کنید اختلاف کمتر می‌شود.');
    }
    const refundDelta = cur.filter((o) => o.status === 'refunded').length - prev.filter((o) => o.status === 'refunded').length;
    if (refundDelta >= 3) {
      paragraphs.push(`تعداد برگشتی‌ها هم نسبت به دوره قبل ${num(refundDelta)} سفارش بیشتر شده است.`);
    }
    return {
      title: 'علت تغییر فروش این دوره',
      paragraphs,
      table: {
        head: ['کانال', 'دوره قبل', 'دوره جاری', 'تغییر'],
        rows: ch.map((r) => [
          r.ch,
          money(r.prev),
          money(r.cur),
          `${r.cur >= r.prev ? '+' : '−'}${money(Math.abs(r.cur - r.prev))}`,
        ]),
      },
    };
  }

  /* بهترین مشتری */
  if (/بهترین مشتری|مشتری برتر|پرمشتری/.test(q)) {
    const agg = new Map<number, { name: string; spent: number; profit: number; orders: number }>();
    for (const o of all.filter(isCountedRevenue)) {
      const e = agg.get(o.customerId) ?? { name: o.customerName, spent: 0, profit: 0, orders: 0 };
      e.spent += o.total;
      e.profit += orderGrossProfit(o);
      e.orders++;
      agg.set(o.customerId, e);
    }
    const list = [...agg.values()];
    const bySpent = [...list].sort((a, b) => b.spent - a.spent)[0];
    const byProfit = [...list].sort((a, b) => b.profit - a.profit)[0];
    return {
      title: 'بهترین مشتریان شما',
      paragraphs: [
        `از نظر مبلغ خرید: «${bySpent.name}» با ${num(bySpent.orders)} سفارش و مجموع ${money(bySpent.spent)}.`,
        `از نظر سود ساخته‌شده: «${byProfit.name}» با ${money(byProfit.profit)} سود ناخالص در ${num(byProfit.orders)} سفارش.`,
        `مجموع مشتریان یکتای شما ${num(list.length)} نفر است. پروفایل کامل هر مشتری را در تب «مشتری ۳۶۰» ببینید.`,
      ],
    };
  }

  /* پرفروش‌ترین محصول */
  if (/(پرفروش‌ترین|پرفروشترین|بهترین محصول|محصول برتر)/.test(q)) {
    const rows = productRows(cur, catalog);
    const byQty = [...rows].sort((a, b) => b.qty - a.qty).slice(0, 5);
    const byProfit = [...rows].sort((a, b) => b.profit - a.profit).slice(0, 5);
    return {
      title: 'پرفروش‌ترین محصولات دوره',
      paragraphs: [`از نظر تعداد: «${byQty[0]?.product.name}» با ${num(byQty[0]?.qty ?? 0)} عدد. از نظر سود: «${byProfit[0]?.product.name}» با ${money(byProfit[0]?.profit ?? 0)}.`],
      table: {
        head: ['محصول', 'تعداد فروش', 'مبلغ فروش', 'سود کالا'],
        rows: byProfit.map((r) => [r.product.name, num(r.qty), money(r.revenue), money(r.profit)]),
      },
    };
  }

  /* برگشتی‌ها */
  if (/(برگشت|مرجوع|استرداد|رجیستری)/.test(q)) {
    const refunded = cur.filter((o) => o.status === 'refunded');
    const rate = cur.length ? (refunded.length / cur.length) * 100 : 0;
    const items = new Map<string, number>();
    for (const o of refunded) for (const it of o.items) items.set(it.name, (items.get(it.name) ?? 0) + it.qty);
    const top = [...items.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    return {
      title: 'گزارش برگشتی‌های دوره',
      paragraphs: [
        `${num(refunded.length)} سفارش برگشت خورده است؛ یعنی ${faPct(rate)} از سفارش‌های دوره و ${money(refunded.reduce((s, o) => s + o.total, 0))} مبلغ.`,
      ],
      table: top.length
        ? { head: ['کالای برگشتی', 'تعداد برگشتی'], rows: top.map(([n, c]) => [n, num(c)]) }
        : undefined,
    };
  }

  /* موجودی و سفارش مجدد */
  if (/(موجودی|سفارش مجدد|تمام می‌شود|رو به اتمام|انبار)/.test(q)) {
    const rp = reorderPoints(cur, catalog, days);
    return {
      title: 'کالاهای رو به اتمام',
      paragraphs: [
        rp.length
          ? `${num(rp.length)} کالا با پوشش کمتر از ۳۰ روز موجودی پیدا شد. بحرانی‌ترین‌ها در جدول پایین آمده‌اند.`
          : 'کالای در معرض اتمام در این دوره پیدا نشد.',
      ],
      table: rp.length
        ? {
            head: ['کالا', 'موجودی', 'فروش روزانه', 'پوشش', 'پیشنهاد خرید'],
            rows: rp.slice(0, 6).map((r) => [
              r.product.name, num(r.stock), `${toFa(r.dailyRate.toFixed(1).replace('.', '٫'))} عدد`,
              `${num(Math.round(r.coverDays))} روز`, `${num(r.suggestQty)} عدد`,
            ]),
          }
        : undefined,
    };
  }

  /* کوپن و تخفیف */
  if (/(کوپن|تخفیف)/.test(q)) {
    const cs = couponStats(cur);
    return {
      title: 'اثربخشی تخفیف و کوپن‌ها',
      paragraphs: [
        `در این دوره ${num(cs.totalUses)} سفارش با کوپن ثبت شده (${faPct(cs.withCouponShare)} از سفارش‌ها) و جمعاً ${money(cs.totalDiscount)} تخفیف داده‌اید.`,
        `میانگین سبد خرید بدون کوپن ${money(cs.baselineAvgBasket)} است. جزئیات هر کد در تب «کوپن و کمپین» آمده است.`,
      ],
      table: cs.rows.length
        ? {
            head: ['کد تخفیف', 'تعداد استفاده', 'فروش ساخته‌شده', 'تخفیف اعطایی'],
            rows: cs.rows.slice(0, 6).map((r) => [r.code, num(r.uses), money(r.revenue), money(r.discount)]),
          }
        : undefined,
    };
  }

  /* سود */
  if (/سود/.test(q)) {
    const gross = counted.reduce((s, o) => s + o.subtotal, 0);
    const discount = counted.reduce((s, o) => s + o.discount, 0);
    const refundedVal = cur.filter((o) => o.status === 'refunded').reduce((s, o) => s + o.total, 0);
    const cogs = counted.reduce((s, o) => s + orderCogs(o), 0);
    const grossProfit = gross - discount - refundedVal - cogs;
    return {
      title: 'خلاصه سود دوره',
      paragraphs: [
        `فروش خالص کالا ${money(gross - discount - refundedVal)} و بهای تمام‌شده ${money(cogs)} است؛ پس سود ناخالص کالا ${money(grossProfit)} می‌شود (حاشیه ${faPct(gross - discount - refundedVal ? (grossProfit / (gross - discount - refundedVal)) * 100 : 0)}).`,
        'سود خالص واقعی بعد از هزینه‌های ثابت و تبلیغات را در تب «سود واقعی» ببینید.',
      ],
    };
  }

  /* مشتریان جدید و تکراری */
  if (/(مشتری)/.test(q) && /(جدید|تکراری|بازگشت|وفادار|خرید مجدد)/.test(q)) {
    const agg = customerAggregates(all, from, to);
    return {
      title: 'مشتریان جدید و خرید مجدد',
      paragraphs: [
        `در کل تاریخچه، ${num(agg.count)} مشتری یکتا دارید و میانگین هر مشتری ${toFa(agg.avgOrders.toFixed(1).replace('.', '٫'))} سفارش ثبت کرده است.`,
        `نرخ خرید مجدد ${faPct(agg.repeatRate)} است و در بازه انتخاب‌شده ${num(agg.newInPeriod)} مشتری برای اولین بار خرید کرده‌اند.`,
        'ارزش طول عمر میانگین هر مشتری از نظر سود ناخالص ' + money(agg.avgProfit) + ' است.',
      ],
    };
  }

  /* پیش‌بینی */
  if (/(پیش‌بینی|پیش بینی|ماه بعد|آینده|۳۰ روز آینده)/.test(q)) {
    const last30 = countedRevenue(all.filter((o) => o.ts >= to - 30 * 86400000 && o.ts < to));
    const prev30 = countedRevenue(all.filter((o) => o.ts >= to - 60 * 86400000 && o.ts < to - 30 * 86400000));
    const growth = prev30 ? Math.max(-0.3, Math.min(0.3, (last30 - prev30) / prev30)) : 0;
    const forecast = last30 * (1 + growth / 2);
    return {
      title: 'پیش‌بینی ۳۰ روز آینده',
      paragraphs: [
        `فروش ۳۰ روز اخیر ${money(last30)} بود. با تعدیل روند اخیر، پیش‌بینی ۳۰ روز آینده حدود ${money(forecast)} است (بازه محتمل ${money(forecast * 0.85)} تا ${money(forecast * 1.15)}).`,
        'پیش‌بینی دقیق‌تر با الگوی روز هفته در «گزارش‌های جهانی ← قیف و پیش‌بینی» است.',
      ],
    };
  }

  /* فروش امروز/دیروز */
  if (/(امروز|دیروز)/.test(q)) {
    const dayStart = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const anchor = dayStart(to - 1);
    const today = countedRevenue(all.filter((o) => dayStart(o.ts) === anchor));
    const yesterday = countedRevenue(all.filter((o) => dayStart(o.ts) === anchor - 86400000));
    const isToday = /امروز/.test(q);
    const val = isToday ? today : yesterday;
    return {
      title: isToday ? 'فروش امروز' : 'فروش دیروز',
      paragraphs: [
        `${isToday ? 'امروز' : 'دیروز'} (${faShortDate(to - 1)}) فروش خالص ${money(val)} ثبت شده است.`,
        isToday ? `دیروز ${money(yesterday)} بود.` : `امروز تا اینجا ${money(today)} ثبت شده است.`,
      ],
    };
  }

  return {
    title: 'می‌توانم این‌ها را از داده شما حساب کنم',
    paragraphs: [
      'من روی داده واقعی سفارش‌ها کار می‌کنم؛ کافی است یکی از این پرسش‌ها را بپرسید:',
    ],
    table: {
      head: ['پرسش‌های نمونه'],
      rows: [
        ['چرا فروش این دوره کم شد؟'],
        ['بهترین مشتری من کیست؟'],
        ['پرفروش‌ترین محصول کدام است؟'],
        ['برگشتی‌های این دوره چقدر است؟'],
        ['کدام کالا رو به اتمام است؟'],
        ['کدام کوپن بیشترین فروش را ساخت؟'],
        ['سود این دوره چقدر است؟'],
        ['پیش‌بینی ۳۰ روز آینده چقدر است؟'],
        ['فروش امروز چقدر است؟'],
      ],
    },
  };
}
