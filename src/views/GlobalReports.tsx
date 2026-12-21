import { useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import type { Order, Product } from '../lib/types';
import { isCountedRevenue } from '../lib/data';
import { pctChange, productRows } from '../lib/analytics';
import { num, toman, compactToman, toFa } from '../lib/format';
import { toJalali, faMonthLabel } from '../lib/jalali';
import { CardHeader } from '../components/ui';

type Tab = 'finance' | 'inventory' | 'customers' | 'cohort' | 'funnelForecast';

const TABS: { id: Tab; label: string }[] = [
  { id: 'finance', label: 'صورت‌های مالی' },
  { id: 'inventory', label: 'موجودی کالا' },
  { id: 'customers', label: 'ارزش مشتری' },
  { id: 'cohort', label: 'نگهداشت مشتری' },
  { id: 'funnelForecast', label: 'قیف و پیش‌بینی' },
];

const faPct = (n: number) => `${toFa(n.toFixed(1).replace('.', '٫'))}٪`;
const faSigned = (n: number) => `${n > 0 ? '+' : n < -0.05 ? '−' : ''}${faPct(Math.abs(n))}`;
const orderCogs = (o: Order) => o.items.reduce((s, it) => s + it.unitCost * it.qty, 0);
const orderGrossProfit = (o: Order) =>
  o.items.reduce((s, it) => s + (it.unitPrice - it.unitCost) * it.qty, 0) - o.discount;

interface Props {
  cur: Order[];
  prev: Order[];
  all: Order[];
  catalog: Product[];
  from: number;
  to: number;
  source: 'demo' | 'woocommerce' | 'csv';
}

export default function GlobalReports({ cur, prev, all, catalog, from, to, source }: Props) {
  const [tab, setTab] = useState<Tab>('finance');
  const days = Math.max(1, Math.round((to - from) / 86400000));

  /* ---------------- صورت سود و زیان ---------------- */
  const pl = useMemo(() => {
    const build = (list: Order[]) => {
      const counted = list.filter(isCountedRevenue);
      const refunded = list.filter((o) => o.status === 'refunded');
      const gross = counted.reduce((s, o) => s + o.subtotal, 0);
      const discount = counted.reduce((s, o) => s + o.discount, 0);
      const returns = refunded.reduce((s, o) => s + (o.subtotal - o.discount), 0);
      const netGoods = gross - discount - returns;
      const cogs = counted.reduce((s, o) => s + orderCogs(o), 0) - refunded.reduce((s, o) => s + orderCogs(o), 0);
      const grossProfit = netGoods - cogs;
      const shippingIncome = counted.reduce((s, o) => s + o.shipping, 0);
      const shippingCost = Math.round(shippingIncome * 0.7);
      const operating = grossProfit + shippingIncome - shippingCost;
      return { gross, discount, returns, netGoods, cogs, grossProfit, shippingIncome, shippingCost, operating };
    };
    return { cur: build(cur), prev: build(prev) };
  }, [cur, prev]);

  const plRows: { label: string; key: keyof typeof pl.cur; kind: 'normal' | 'cost' | 'total' | 'sub' }[] = [
    { label: 'فروش ناخالص (قبل از تخفیف)', key: 'gross', kind: 'normal' },
    { label: 'تخفیف اعطایی', key: 'discount', kind: 'cost' },
    { label: 'برگشتی و استرداد', key: 'returns', kind: 'cost' },
    { label: 'فروش خالص کالا', key: 'netGoods', kind: 'sub' },
    { label: 'بهای تمام‌شده کالای فروش‌رفته', key: 'cogs', kind: 'cost' },
    { label: 'سود ناخالص کالا', key: 'grossProfit', kind: 'sub' },
    { label: 'درآمد ارسال دریافتی از مشتری', key: 'shippingIncome', kind: 'normal' },
    { label: 'هزینه ارسال (برآوردی)', key: 'shippingCost', kind: 'cost' },
    { label: 'سود عملیاتی برآوردی دوره', key: 'operating', kind: 'total' },
  ];

  /* ---------------- جریان نقد ---------------- */
  const cash = useMemo(() => {
    const counted = cur.filter(isCountedRevenue);
    const inflowOrders = cur.filter(
      (o) => o.status === 'completed' || (o.status === 'processing' && o.payment !== 'پرداخت در محل'),
    );
    const inflow = inflowOrders.reduce((s, o) => s + o.total, 0);
    const codReceivable = cur
      .filter((o) => o.status === 'processing' && o.payment === 'پرداخت در محل')
      .reduce((s, o) => s + o.total, 0);
    const outRefunds = cur.filter((o) => o.status === 'refunded').reduce((s, o) => s + o.total, 0);
    const outShipping = Math.round(counted.reduce((s, o) => s + o.shipping, 0) * 0.7);
    const outGoods = counted.reduce((s, o) => s + orderCogs(o), 0);
    const net = inflow - outRefunds - outShipping - outGoods;

    const bucketDays = days <= 45 ? 1 : 7;
    const bucketCount = Math.max(1, Math.ceil(days / bucketDays));
    const buckets: { label: string; net: number; inflow: number }[] = [];
    for (let i = 0; i < bucketCount; i++) {
      const bFrom = from + i * bucketDays * 86400000;
      const bTo = Math.min(to, bFrom + bucketDays * 86400000);
      const inB = (o: Order) => o.ts >= bFrom && o.ts < bTo;
      const inflowB = inflowOrders.filter(inB).reduce((s, o) => s + o.total, 0);
      const outB =
        cur.filter((o) => o.status === 'refunded' && inB(o)).reduce((s, o) => s + o.total, 0) +
        counted.filter(inB).reduce((s, o) => s + orderCogs(o) + o.shipping * 0.7, 0);
      buckets.push({ label: '', net: inflowB - outB, inflow: inflowB });
    }
    return { inflow, codReceivable, outRefunds, outShipping, outGoods, net, buckets, bucketDays };
  }, [cur, from, to, days]);

  const cashMax = Math.max(...cash.buckets.map((b) => Math.abs(b.net)), 1);

  /* ---------------- موجودی ---------------- */
  const inventory = useMemo(() => {
    const valid = catalog.filter((p) => p.stock < 900);
    const excluded = catalog.length - valid.length;
    const soldMap = new Map(productRows(cur, catalog).map((r) => [r.product.id, r]));
    const invValue = valid.reduce((s, p) => s + p.stock * p.cost, 0);
    const soldQty = valid.reduce((s, p) => s + (soldMap.get(p.id)?.qty ?? 0), 0);
    const stockQty = valid.reduce((s, p) => s + p.stock, 0);
    const cogsPeriod = valid.reduce((s, p) => s + (soldMap.get(p.id)?.qty ?? 0) * p.cost, 0);
    const turnoverAnnual = invValue > 0 ? (cogsPeriod / invValue) * (365 / days) : 0;
    const daysOnHand = turnoverAnnual > 0 ? 365 / turnoverAnnual : 0;
    const sellThrough = soldQty + stockQty > 0 ? (soldQty / (soldQty + stockQty)) * 100 : 0;

    const byCat = new Map<string, { sold: number; stock: number; sell: number }>();
    for (const p of valid) {
      const e = byCat.get(p.category) ?? { sold: 0, stock: 0, sell: 0 };
      e.sold += soldMap.get(p.id)?.qty ?? 0;
      e.stock += p.stock;
      e.sell += soldMap.get(p.id)?.revenue ?? 0;
      byCat.set(p.category, e);
    }
    const catRows = [...byCat.entries()].map(([name, e]) => ({
      name,
      sold: e.sold,
      stock: e.stock,
      sellThrough: e.sold + e.stock > 0 ? (e.sold / (e.sold + e.stock)) * 100 : 0,
      daysLeft: e.sold > 0 ? Math.round(e.stock / (e.sold / days)) : null as number | null,
    })).sort((a, b) => b.sellThrough - a.sellThrough);

    const dead = valid
      .filter((p) => (soldMap.get(p.id)?.qty ?? 0) === 0 && p.stock > 0)
      .sort((a, b) => b.stock * b.cost - a.stock * a.cost)
      .slice(0, 8);

    return { valid, excluded, invValue, soldQty, stockQty, cogsPeriod, turnoverAnnual, daysOnHand, sellThrough, catRows, dead };
  }, [catalog, cur, days]);

  /* ---------------- مشتری: CLV و RFM ---------------- */
  const customers = useMemo(() => {
    const countedAll = all.filter(isCountedRevenue);
    const refTs = countedAll.length ? Math.max(...countedAll.map((o) => o.ts)) : to;
    const map = new Map<number, { id: number; name: string; spent: number; profit: number; orders: number; first: number; last: number }>();
    for (const o of countedAll) {
      const e = map.get(o.customerId) ?? { id: o.customerId, name: o.customerName, spent: 0, profit: 0, orders: 0, first: o.ts, last: o.ts };
      e.spent += o.total;
      e.profit += orderGrossProfit(o);
      e.orders++;
      e.first = Math.min(e.first, o.ts);
      e.last = Math.max(e.last, o.ts);
      map.set(o.customerId, e);
    }
    const list = [...map.values()];
    const spentArr = list.map((c) => c.spent).sort((a, b) => a - b);
    const median = spentArr.length ? spentArr[Math.floor(spentArr.length / 2)] : 0;
    const avgSpent = list.length ? list.reduce((s, c) => s + c.spent, 0) / list.length : 0;
    const avgProfit = list.length ? list.reduce((s, c) => s + c.profit, 0) / list.length : 0;
    const avgOrders = list.length ? list.reduce((s, c) => s + c.orders, 0) / list.length : 0;
    const repeatCust = list.filter((c) => c.orders >= 2);
    const repeatRate = list.length ? (repeatCust.length / list.length) * 100 : 0;
    const repeatRevenueShare = list.length
      ? (repeatCust.reduce((s, c) => s + c.spent, 0) / Math.max(1, list.reduce((s, c) => s + c.spent, 0))) * 100
      : 0;

    type SegKey = 'champions' | 'loyal' | 'atRisk' | 'new' | 'coldOne' | 'review';
    const segOf = (c: (typeof list)[number]): SegKey => {
      const recencyDays = (refTs - c.last) / 86400000;
      if (c.orders >= 4) return 'champions';
      if (c.orders >= 2 && recencyDays > 60) return 'atRisk';
      if (c.orders >= 2) return 'loyal';
      if (c.orders === 1 && recencyDays <= 45) return 'new';
      if (c.orders === 1) return 'coldOne';
      return 'review';
    };
    const segDefs: { key: SegKey; label: string; action: string }[] = [
      { key: 'champions', label: 'قهرمان‌ها', action: 'به‌عنوان سفیر برند نگهشان دار؛ دسترسی زودهنگام به محصول جدید' },
      { key: 'loyal', label: 'وفادارها', action: 'برنامه باشگاه مشتریان و پیشنهاد خرید مجدد' },
      { key: 'atRisk', label: 'در معرض ریزش', action: 'پیامک «دلمون برات تنگ شده» + کد تخفیف بازگشت' },
      { key: 'new', label: 'تازه‌واردها', action: 'پیام خوش‌آمد و پیشنهاد دومین خرید در ۳۰ روز اول' },
      { key: 'coldOne', label: 'یک‌بارخرید سرد', action: 'کمپین بازگشت؛ اگر برنگشت، بودجه را روی تازه‌واردها بگذار' },
      { key: 'review', label: 'نیاز به بررسی', action: 'بررسی دستی رفتار خرید' },
    ];
    const segments = segDefs.map((d) => {
      const members = list.filter((c) => segOf(c) === d.key);
      return { ...d, count: members.length, spent: members.reduce((s, c) => s + c.spent, 0) };
    }).filter((s) => s.count > 0);

    return { total: list.length, avgSpent, median, avgProfit, avgOrders, repeatRate, repeatRevenueShare, segments, totalSpent: list.reduce((s, c) => s + c.spent, 0) };
  }, [all, to]);

  /* ---------------- کوهورت نگهداشت ---------------- */
  const cohort = useMemo(() => {
    const countedAll = all.filter(isCountedRevenue).sort((a, b) => a.ts - b.ts);
    const monthKey = (ts: number) => { const j = toJalali(ts); return j.jy * 12 + j.jm; };
    const custMonths = new Map<number, Set<number>>();
    const custFirst = new Map<number, number>();
    let lastMi = -Infinity;
    for (const o of countedAll) {
      const mi = monthKey(o.ts);
      lastMi = Math.max(lastMi, mi);
      if (!custMonths.has(o.customerId)) { custMonths.set(o.customerId, new Set()); custFirst.set(o.customerId, mi); }
      custMonths.get(o.customerId)!.add(mi);
    }
    const groups = new Map<number, number[]>();
    for (const [cid, firstMi] of custFirst) {
      const arr = groups.get(firstMi) ?? [];
      arr.push(cid);
      groups.set(firstMi, arr);
    }
    const MAXK = 7;
    const rows = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([mi, members]) => {
      const firstTs = countedAll.find((o) => monthKey(o.ts) === mi)?.ts ?? from;
      const cells: (number | null)[] = [];
      for (let k = 0; k <= MAXK; k++) {
        if (mi + k > lastMi) { cells.push(null); continue; }
        const retained = members.filter((cid) => custMonths.get(cid)?.has(mi + k)).length;
        cells.push(members.length ? (retained / members.length) * 100 : 0);
      }
      return { label: faMonthLabel(firstTs), size: members.length, cells };
    });

    const curCust = new Set(cur.filter(isCountedRevenue).map((o) => o.customerId));
    const prevCust = new Set(prev.filter(isCountedRevenue).map((o) => o.customerId));
    const churn = prevCust.size
      ? ([...prevCust].filter((id) => !curCust.has(id)).length / prevCust.size) * 100
      : 0;
    return { rows, churn, prevCount: prevCust.size };
  }, [all, cur, prev, from]);

  /* ---------------- قیف پرداخت ---------------- */
  const funnel = useMemo(() => {
    const total = cur.length;
    const paid = cur.filter((o) => ['completed', 'processing', 'refunded'].includes(o.status)).length;
    const completed = cur.filter((o) => o.status === 'completed').length;
    return [
      { label: 'سفارش ثبت‌شده', count: total },
      { label: 'پرداخت موفق یا در جریان', count: paid },
      { label: 'تکمیل‌شده و نهایی', count: completed },
    ].map((s, i, arr) => ({
      ...s,
      shareOfFirst: total ? (s.count / total) * 100 : 0,
      convFromPrev: i === 0 ? null : arr[i - 1].count ? (s.count / arr[i - 1].count) * 100 : 0,
    }));
  }, [cur]);
  const funnelStuck = cur.filter((o) => ['pending', 'on-hold', 'cancelled'].includes(o.status)).length;

  /* ---------------- پیش‌بینی فروش ---------------- */
  const forecast = useMemo(() => {
    const countedAll = all.filter(isCountedRevenue);
    const dayStart = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const endDay = dayStart(to);
    const N = 90;
    const daily: number[] = [];
    const byDay = new Map<number, number>();
    for (const o of countedAll) byDay.set(dayStart(o.ts), (byDay.get(dayStart(o.ts)) ?? 0) + o.total);
    for (let i = N - 1; i >= 0; i--) daily.push(byDay.get(endDay - i * 86400000) ?? 0);

    const n = daily.length;
    const meanX = (n - 1) / 2;
    const meanY = daily.reduce((s, v) => s + v, 0) / Math.max(1, n);
    let num_ = 0, den = 0;
    daily.forEach((y, x) => { num_ += (x - meanX) * (y - meanY); den += (x - meanX) ** 2; });
    const slope = den ? num_ / den : 0;
    const intercept = meanY - slope * meanX;

    const wdSum = new Array(7).fill(0);
    const wdCnt = new Array(7).fill(0);
    daily.forEach((y, i) => {
      const wd = new Date(endDay - (n - 1 - i) * 86400000).getDay();
      wdSum[wd] += y; wdCnt[wd]++;
    });
    const factors = wdSum.map((s, i) => (wdCnt[i] && meanY ? s / wdCnt[i] / meanY : 1));
    const fMean = factors.reduce((s, v) => s + v, 0) / 7 || 1;

    const future: number[] = [];
    for (let i = 1; i <= 30; i++) {
      const dTs = endDay + i * 86400000;
      const base = Math.max(0, intercept + slope * (n - 1 + i));
      future.push(base * (factors[new Date(dTs).getDay()] / fMean));
    }
    const total30 = future.reduce((s, v) => s + v, 0);
    const weeks = [0, 1, 2, 3].map((w) => future.slice(w * 7, w * 7 + 7).reduce((s, v) => s + v, 0));
    return { total30, weeks, maxWeek: Math.max(...weeks, 1) };
  }, [all, to]);

  const changeCell = (curV: number, prevV: number, invert = false) => {
    const d = pctChange(curV, prevV);
    const good = invert ? d < 0 : d > 0;
    return (
      <span style={{ color: Math.abs(d) < 0.5 ? 'var(--ink-3)' : good ? 'var(--green)' : 'var(--red)', fontWeight: 700, fontSize: 12.5 }}>
        {faSigned(d)}
      </span>
    );
  };

  return (
    <div>
      <div className="segmented seg-tabs" style={{ marginBottom: 18 }} role="tablist" aria-label="نوع گزارش جهانی">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      {tab === 'finance' && (
        <div className="stack" style={{ gap: 18 }}>
          <div className="card">
            <CardHeader title="صورت سود و زیان" sub={`برای بازه انتخاب‌شده · مقایسه با دوره قبل (معادل)`} />
            <div className="table-wrap">
              <table className="tbl" style={{ minWidth: 560 }}>
                <thead><tr><th>شرح</th><th>دوره جاری (تومان)</th><th>دوره قبل (تومان)</th><th>تغییر</th></tr></thead>
                <tbody>
                  {plRows.map((r) => (
                    <tr key={r.key} className={r.kind === 'total' ? 'stmt-total' : undefined}>
                      <td style={{ fontWeight: r.kind === 'sub' || r.kind === 'total' ? 800 : 500 }}>{r.label}</td>
                      <td className="num">{num(pl.cur[r.key])}</td>
                      <td className="muted" style={{ fontSize: 13 }}>{num(pl.prev[r.key])}</td>
                      <td>{changeCell(pl.cur[r.key], pl.prev[r.key], r.kind === 'cost')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card-bd" style={{ paddingTop: 4 }}>
              <p className="muted-text" style={{ fontSize: 12.5 }}>
                حاشیه سود کالا: <b style={{ color: 'var(--ink)' }}>{faPct(pl.cur.netGoods ? (pl.cur.grossProfit / pl.cur.netGoods) * 100 : 0)}</b>
                {' '}· حاشیه سود عملیاتی برآوردی: <b style={{ color: 'var(--ink)' }}>{faPct(pl.cur.netGoods ? (pl.cur.operating / pl.cur.netGoods) * 100 : 0)}</b>
              </p>
            </div>
          </div>

          <div className="card">
            <CardHeader title="جریان وجوه نقد عملیاتی" sub="پول واقعیِ وارد و خارج‌شده در این دوره — سود با نقد فرق دارد" />
            <div className="card-bd">
              <div className="kv-grid" style={{ border: '1px solid var(--border)', borderRadius: 14, overflow: 'hidden', marginBottom: 18 }}>
                <div><div className="k">نقد وصول‌شده از مشتریان</div><div className="v">{compactToman(cash.inflow)} <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>تومان</span></div></div>
                <div><div className="k">خروجی نقد (استرداد + ارسال + خرید کالا)</div><div className="v">{compactToman(cash.outRefunds + cash.outShipping + cash.outGoods)} <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>تومان</span></div></div>
                <div><div className="k">خالص جریان نقد عملیاتی</div><div className="v" style={{ color: cash.net >= 0 ? 'var(--green)' : 'var(--red)' }}>{compactToman(cash.net)} <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>تومان</span></div></div>
              </div>
              <div className="cash-bar-wrap" dir="ltr">
                {cash.buckets.map((b, i) => (
                  <div key={i} title={`${cash.bucketDays === 1 ? 'روز' : 'هفته'} ${num(i + 1)}: خالص ${compactToman(b.net)} تومان`}
                    className="cash-bar"
                    style={{ height: `${Math.max(2, (Math.abs(b.net) / cashMax) * 100)}%`, background: b.net >= 0 ? 'var(--primary)' : 'var(--red)', opacity: 0.85 }} />
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--ink-4)', marginTop: 8 }}>
                <span>ابتدای دوره</span><span>{cash.bucketDays === 1 ? 'خالص نقد هر روز' : 'خالص نقد هر هفته'}</span><span>انتهای دوره</span>
              </div>
              <div className="alert-box" style={{ marginTop: 16, background: 'var(--card-soft)', color: 'var(--ink-2)' }}>
                <Info size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  فرض‌های محاسبه: پرداخت در محلِ هنوز تحویل‌شده‌نشده ({compactToman(cash.codReceivable)} تومان) نقد محسوب نشده؛
                  هزینه ارسال ۷۰٪ مبلغ ارسال دریافتی فرض شده؛ خرید کالا معادل بهای تمام‌شده فروش رفته در نظر گرفته شده.
                  در اتصال واقعی، هزینه ارسال از افزونه حمل‌ونقل ووکامرس و تسویه درگاه از صورت‌حساب بانک خوانده می‌شود.
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'inventory' && (
        <div className="stack" style={{ gap: 18 }}>
          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', marginBottom: 0 }}>
            {[
              { label: 'ارزش موجودی فعلی انبار', value: `${compactToman(inventory.invValue)} تومان`, sub: `${num(inventory.stockQty)} کالا در انبار` },
              { label: 'گردش موجودی (سالانه)', value: `${inventory.turnoverAnnual.toFixed(1).replace('.', '٫')} بار`, sub: 'بهای فروش رفته ÷ ارزش موجودی' },
              { label: 'روزهای موجودی', value: inventory.daysOnHand > 0 ? `${num(Math.round(inventory.daysOnHand))} روز` : '—', sub: 'موجودی فعلی چند روز فروش را پوشش می‌دهد' },
              { label: 'نرخ فروش‌رفتگی دوره', value: faPct(inventory.sellThrough), sub: 'فروخته‌شده ÷ (فروخته‌شده + مانده انبار)' },
            ].map((s) => (
              <div className="card kpi-card" key={s.label}>
                <div className="kpi-label">{s.label}</div>
                <div className="kpi-value" style={{ fontSize: 24 }}>{s.value}</div>
                <div className="kpi-foot">{s.sub}</div>
              </div>
            ))}
          </div>

          <div className="card">
            <CardHeader title="فروش‌رفتگی به تفکیک دسته" sub="کدام دسته سریع می‌چرخد و کدام پول در انبار خوابیده است" />
            <div className="table-wrap">
              <table className="tbl" style={{ minWidth: 560 }}>
                <thead><tr><th>دسته</th><th>فروخته‌شده</th><th>مانده انبار</th><th>فروش‌رفتگی</th><th>روزهای پوشش موجودی</th></tr></thead>
                <tbody>
                  {inventory.catRows.map((r) => (
                    <tr key={r.name}>
                      <td style={{ fontWeight: 700 }}>{r.name}</td>
                      <td className="num">{num(r.sold)}</td>
                      <td className="num">{num(r.stock)}</td>
                      <td>
                        <span style={{ fontWeight: 800, color: r.sellThrough >= 40 ? 'var(--green)' : r.sellThrough >= 15 ? 'var(--ink)' : 'var(--red)' }}>{faPct(r.sellThrough)}</span>
                      </td>
                      <td className="muted" style={{ fontSize: 13 }}>{r.daysLeft === null ? 'فروش نداشته' : `${num(r.daysLeft)} روز`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <CardHeader title="کالای راکد؛ پول خوابیده در انبار" sub="موجودی دارد ولی در این دوره فروش نداشته است" />
            <div className="table-wrap">
              <table className="tbl" style={{ minWidth: 520 }}>
                <thead><tr><th>کالا</th><th>دسته</th><th>موجودی انبار</th><th>ارزش راکد (تومان)</th></tr></thead>
                <tbody>
                  {inventory.dead.map((p) => (
                    <tr key={p.id}>
                      <td style={{ fontWeight: 600 }}>{p.name}</td>
                      <td className="muted">{p.category}</td>
                      <td className="num">{num(p.stock)}</td>
                      <td className="num" style={{ color: 'var(--red)' }}>{num(p.stock * p.cost)}</td>
                    </tr>
                  ))}
                  {inventory.dead.length === 0 && <tr><td colSpan={4} className="empty-state">کالای راکدی در این دوره نیست</td></tr>}
                </tbody>
              </table>
            </div>
            {inventory.excluded > 0 && (
              <div className="card-bd" style={{ paddingTop: 0 }}>
                <p className="muted-text" style={{ fontSize: 12 }}>توجه: {num(inventory.excluded)} قلم از داده واردشده موجودی معتبر نداشت و در محاسبه انبار نیامده است.</p>
              </div>
            )}
            {source !== 'demo' && <div className="card-bd" style={{ paddingTop: 0 }}><p className="muted-text" style={{ fontSize: 12 }}>در اتصال واقعی، موجودی هر قلم از API محصولات ووکامرس خوانده می‌شود.</p></div>}
          </div>
        </div>
      )}

      {tab === 'customers' && (
        <div className="stack" style={{ gap: 18 }}>
          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', marginBottom: 0 }}>
            {[
              { label: 'ارزش طول عمر مشتری (میانگین خرید)', value: `${compactToman(customers.avgSpent)} تومان`, sub: 'بر اساس کل تاریخچه سفارش‌ها' },
              { label: 'ارزش طول عمر مشتری (میانگین سود)', value: `${compactToman(customers.avgProfit)} تومان`, sub: 'سود ناخالص هر مشتری در طول رابطه' },
              { label: 'میانه خرید هر مشتری', value: `${compactToman(customers.median)} تومان`, sub: 'نصف مشتری‌ها از این بیشتر خریده‌اند' },
              { label: 'نرخ خرید مجدد مشتریان', value: faPct(customers.repeatRate), sub: `${faPct(customers.repeatRevenueShare)} از درآمد کل از مشتریان چندخریده است` },
            ].map((s) => (
              <div className="card kpi-card" key={s.label}>
                <div className="kpi-label">{s.label}</div>
                <div className="kpi-value" style={{ fontSize: 23 }}>{s.value}</div>
                <div className="kpi-foot">{s.sub}</div>
              </div>
            ))}
          </div>

          <div className="card">
            <CardHeader title="بخش‌بندی مشتریان (RFM)" sub="بر اساس تازگی خرید، تعداد سفارش و مبلغ خرید — برای هر بخش یک کار مشخص" />
            <div className="table-wrap">
              <table className="tbl" style={{ minWidth: 640 }}>
                <thead><tr><th>بخش مشتریان</th><th>تعداد مشتری</th><th>سهم از درآمد</th><th>کار پیشنهادی</th></tr></thead>
                <tbody>
                  {customers.segments.map((s) => (
                    <tr key={s.key}>
                      <td style={{ fontWeight: 800 }}>{s.label}</td>
                      <td className="num">{num(s.count)}</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div className="progress" style={{ width: 110 }}><i style={{ width: `${customers.totalSpent ? (s.spent / customers.totalSpent) * 100 : 0}%`, background: 'var(--primary)' }} /></div>
                          <span className="num">{faPct(customers.totalSpent ? (s.spent / customers.totalSpent) * 100 : 0)}</span>
                        </div>
                      </td>
                      <td className="muted" style={{ fontSize: 13 }}>{s.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card-bd" style={{ paddingTop: 2 }}>
              <p className="muted-text" style={{ fontSize: 12.5 }}>
                نسبت LTV به CAC وقتی معنادار است که هزینه جذب مشتری (تبلیغات) مشخص باشد؛ در اتصال واقعی هزینه تبلیغ هر کانال را می‌توانید وارد کنید تا این نسبت در برابر معیار رایج ۳:۱ سنجیده شود.
                میانگین خرید هر مشتری در داده فعلی: {customers.avgOrders.toFixed(1).replace('.', '٫')} سفارش.
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'cohort' && (
        <div className="stack" style={{ gap: 18 }}>
          <div className="card">
            <CardHeader
              title="نگهداشت کوهورت مشتریان"
              sub="هر ردیف: مشتریانی که اولین خریدشان در آن ماه بوده؛ ستون‌ها: چند درصدشان در ماه‌های بعد برگشتند"
              right={<span className="tag">ریزش نسبت به دوره قبل: {faPct(cohort.churn)} ({num(cohort.prevCount)} مشتری)</span>}
            />
            <div className="table-wrap keep-scroll">
              <table className="tbl" style={{ minWidth: 640 }}>
                <thead>
                  <tr><th>اولین خرید</th><th>تعداد مشتری</th>{[0, 1, 2, 3, 4, 5, 6, 7].map((k) => <th key={k}>ماه +{num(k)}</th>)}</tr>
                </thead>
                <tbody>
                  {cohort.rows.map((r) => (
                    <tr key={r.label}>
                      <td style={{ fontWeight: 700 }}>{r.label}</td>
                      <td className="num">{num(r.size)}</td>
                      {r.cells.map((v, i) => (
                        <td key={i}>
                          {v === null ? (
                            <span style={{ color: 'var(--ink-4)' }}>—</span>
                          ) : (
                            <span className="tag" style={{
                              background: `rgba(0,113,227,${(v / 100 * 0.85).toFixed(2)})`,
                              color: v > 58 ? '#fff' : 'var(--ink)',
                              minWidth: 52, textAlign: 'center', display: 'inline-block',
                            }}>{faPct(v)}</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {cohort.rows.length === 0 && <tr><td colSpan={10} className="empty-state">داده کافی برای کوهورت وجود ندارد</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="card-bd" style={{ paddingTop: 2 }}>
              <p className="muted-text" style={{ fontSize: 12.5 }}>
                خانه‌های «—» یعنی آن ماه هنوز در داده نیامده است. افت سریع ستون‌های اول یعنی مشتری جدید برنمی‌گردد؛ بهبود آن معمولاً با پیام دومین خرید در ۳۰ روز اول اتفاق می‌افتد.
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'funnelForecast' && (
        <div className="stack" style={{ gap: 18 }}>
          <div className="grid-2eq">
            <div className="card">
              <CardHeader title="قیف پرداخت سفارش‌ها" sub="از ثبت سفارش تا نهایی‌شدن — از داده واقعی سفارش‌ها" />
              <div className="card-bd" style={{ paddingTop: 10 }}>
                {funnel.map((f, i) => (
                  <div key={f.label} style={{ marginBottom: i < funnel.length - 1 ? 18 : 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, marginBottom: 7 }}>
                      <span style={{ fontWeight: 700 }}>{f.label}</span>
                      <span><b>{num(f.count)}</b>{f.convFromPrev !== null && <span className="muted"> · تبدیل از مرحله قبل: {faPct(f.convFromPrev)}</span>}</span>
                    </div>
                    <div className="progress" style={{ height: 12 }}>
                      <i style={{ width: `${Math.max(2, f.shareOfFirst)}%`, background: i === funnel.length - 1 ? 'var(--green)' : 'var(--primary)' }} />
                    </div>
                  </div>
                ))}
                <p className="muted-text" style={{ fontSize: 12.5, marginTop: 14, lineHeight: 1.8 }}>
                  {num(funnelStuck)} سفارش در پرداخت متوقف شده‌اند ({faPct(cur.length ? (funnelStuck / cur.length) * 100 : 0)}).
                  بازدید و افزودن به سبد در داده سفارش ووکامرس نیست؛ برای قیف کامل، Google Analytics یا افزونه آمار فروشگاه را وصل کنید.
                </p>
              </div>
            </div>

            <div className="card">
              <CardHeader title="پیش‌بینی فروش ۳۰ روز آینده" sub="روند ۹۰ روز اخیر + الگوی روز هفته" />
              <div className="card-bd">
                <div style={{ fontSize: 30, fontWeight: 900, letterSpacing: '-0.01em' }}>{compactToman(forecast.total30)} <span style={{ fontSize: 14, color: 'var(--ink-3)', fontWeight: 600 }}>تومان</span></div>
                <p className="muted-text" style={{ fontSize: 12.5, marginTop: 4 }}>
                  بازه محتمل (با ±۱۵٪ خطا): {compactToman(forecast.total30 * 0.85)} تا {compactToman(forecast.total30 * 1.15)} تومان
                </p>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, height: 130, marginTop: 22 }} dir="ltr">
                  {forecast.weeks.map((w, i) => (
                    <div key={i} style={{ flex: 1, textAlign: 'center' }}>
                      <div style={{ fontSize: 11.5, fontWeight: 800, marginBottom: 6, color: 'var(--ink-2)' }}>{compactToman(w)}</div>
                      <div className="cash-bar" style={{ height: `${(w / forecast.maxWeek) * 88}px`, width: '100%', background: 'var(--primary)', opacity: 0.9, borderRadius: '8px 8px 0 0' }} title={`هفته ${num(i + 1)}: ${compactToman(w)} تومان`} />
                      <div style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 7 }}>هفته {num(i + 1)}</div>
                    </div>
                  ))}
                </div>
                <p className="muted-text" style={{ fontSize: 12.5, marginTop: 16, lineHeight: 1.8 }}>
                  روش: رگرسیون خطی روی فروش روزانه ۹۰ روز اخیر، تعدیل‌شده با اثر روز هفته. کمپین‌ها و تعطیلات رسمی در پیش‌بینی نیستند؛ برای تصمیم خرید موجودی، بازه بالا و پایین را هم در نظر بگیرید.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
