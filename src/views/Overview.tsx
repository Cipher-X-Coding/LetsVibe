import { useMemo, useState } from 'react';
import {
  Banknote, ShoppingCart, Receipt, PiggyBank, Lightbulb, AlertTriangle, Info,
  ArrowLeft, Package, PlugZap, Trophy,
} from 'lucide-react';
import type { Order, Product } from '../lib/types';
import { STATUS_LABELS, type OrderStatus } from '../lib/types';
import {
  summarize, pctChange, timeSeries, byCategory, groupBy, productRows, type Insight,
} from '../lib/analytics';
import { num, toman, compactToman } from '../lib/format';
import { AreaChart, Donut, RankBars, Sparkline, CHART_COLORS } from '../components/charts';
import { Delta, CardHeader, Legend, StatusPill } from '../components/ui';
import type { View } from '../components/Sidebar';

interface Props {
  cur: Order[];
  prev: Order[];
  from: number;
  to: number;
  compare: boolean;
  catalog: Product[];
  insights: Insight[];
  source: 'demo' | 'woocommerce' | 'csv';
  autoGranularity: 'day' | 'week' | 'month';
  setView: (v: View) => void;
}

export default function Overview({ cur, prev, from, to, compare, catalog, insights, source, autoGranularity, setView }: Props) {
  const [granularity, setGranularity] = useState<'day' | 'week' | 'month' | null>(null);
  const g = granularity ?? autoGranularity;

  const s = useMemo(() => summarize(cur), [cur]);
  const ps = useMemo(() => summarize(prev), [prev]);
  const series = useMemo(() => timeSeries(cur, prev, from, to, g), [cur, prev, from, to, g]);
  const cats = useMemo(() => byCategory(cur), [cur]);
  const channels = useMemo(() => groupBy(cur, (o) => o.channel), [cur]);
  const provinces = useMemo(() => groupBy(cur, (o) => o.province).slice(0, 6), [cur]);
  const topProducts = useMemo(() => productRows(cur, catalog).slice(0, 5), [cur, catalog]);

  const statusCounts = useMemo(() => {
    const m = new Map<OrderStatus, number>();
    for (const o of cur) m.set(o.status, (m.get(o.status) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [cur]);

  const kpis = [
    {
      label: 'چقدر فروختیم؟',
      icon: Banknote,
      value: <>{compactToman(s.revenue)} <span className="unit">تومان</span></>,
      full: toman(s.revenue),
      delta: pctChange(s.revenue, ps.revenue),
      spark: series.map((p) => p.revenue),
      color: '#0d7a74',
    },
    {
      label: 'چند نفر خریدند؟',
      icon: ShoppingCart,
      value: <>{num(s.orders)} <span className="unit">سفارش</span></>,
      full: num(s.orders),
      delta: pctChange(s.orders, ps.orders),
      spark: series.map((p) => p.orders),
      color: '#5b8c6a',
    },
    {
      label: 'هر خرید چقدر شد؟',
      icon: Receipt,
      value: <>{compactToman(s.aov)} <span className="unit">تومان</span></>,
      full: toman(s.aov),
      delta: pctChange(s.aov, ps.aov),
      spark: series.map((p) => (p.orders ? p.revenue / p.orders : 0)),
      color: '#d99a26',
    },
    {
      label: 'سودمان چقدر شد؟',
      icon: PiggyBank,
      value: <>{compactToman(s.profit)} <span className="unit">تومان</span></>,
      full: toman(s.profit),
      delta: pctChange(s.profit, ps.profit),
      spark: series.map((p) => p.revenue * 0.32),
      color: '#c05f33',
    },
  ];

  return (
    <div className="stack" style={{ gap: 18 }}>
      {source === 'demo' && (
        <div className="banner banner-demo">
          <Info size={18} style={{ flexShrink: 0 }} />
          <span>
            <b>این‌ها عددهای تمرینی‌اند.</b> دیتای زیر نمونه است (یک سال سفارش، شبیه دکان واقعی) تا ببینی دفتر چطور کار می‌کند.
            برای دیدن فروش واقعی دکان خودت، سایتت را وصل کن.
          </span>
          <button className="btn btn-primary btn-sm" style={{ marginInlineStart: 'auto' }} onClick={() => setView('connect')}>
            <PlugZap size={15} /> وصل کردن دکانم
          </button>
        </div>
      )}

      {/* KPIها */}
      <div className="kpi-grid" style={{ marginBottom: 0 }}>
        {kpis.map((k) => (
          <div className="card kpi-card" key={k.label} title={k.full}>
            <div className="kpi-label"><k.icon size={15} style={{ color: k.color }} /> {k.label}</div>
            <div className="kpi-value">{k.value}</div>
            {compare ? <Delta value={k.delta} /> : <div className="kpi-foot">مقایسه با قبل خاموش است</div>}
            <div className="kpi-spark" dir="ltr"><Sparkline values={k.spark} color={k.color} height={34} /></div>
          </div>
        ))}
      </div>

      {/* نمودار اصلی + بینش */}
      <div className="grid-2">
        <div className="card card-arch">
          <CardHeader
            title="فروش، روزبه‌روز"
            sub="چقدر فروختیم؛ خط‌چین یعنی دوره قبل"
            right={
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <Legend items={[{ label: 'دوره جاری', color: '#0d7a74' }, ...(compare ? [{ label: 'دوره قبل', color: '#a8b3a2', dashed: true }] : [])]} />
                <div className="segmented">
                  {([['day', 'روزانه'], ['week', 'هفتگی'], ['month', 'ماهانه']] as const).map(([v, l]) => (
                    <button key={v} className={g === v ? 'active' : ''} onClick={() => setGranularity(v)}>{l}</button>
                  ))}
                </div>
              </div>
            }
          />
          <div className="card-bd">
            <AreaChart points={series} compare={compare} />
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 12, fontSize: 12.5, color: '#6f7f73' }}>
              <span>فروش این مدت: <b style={{ color: '#22302a' }}>{toman(s.revenue)}</b></span>
              <span>تخفیف‌هایی که دادیم: <b style={{ color: '#22302a' }}>{toman(s.discount)}</b></span>
              <span>مرجوعی: <b style={{ color: '#b23a2e' }}>{num(s.refundedCount)} سفارش</b></span>
            </div>
          </div>
        </div>

        <div className="card">
          <CardHeader title="نکته‌های دفتر بازار" sub="چیزهایی که از اعداد این مدت فهمیدیم" right={<Lightbulb size={18} style={{ color: '#d99a26' }} />} />
          <div className="card-bd" style={{ paddingTop: 2 }}>
            {insights.map((ins, i) => (
              <div className="insight" key={i}>
                <div className={`insight-icon ${ins.tone}`}>
                  {ins.tone === 'positive' ? <Trophy size={18} /> : ins.tone === 'warning' ? <AlertTriangle size={18} /> : <Info size={18} />}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h4>{ins.title}</h4>
                  <p>{ins.body}</p>
                </div>
                {ins.metric && <span className="metric" style={{ color: ins.tone === 'warning' ? '#b23a2e' : ins.tone === 'positive' ? '#2e7d4f' : '#0d7a74' }}>{ins.metric}</span>}
              </div>
            ))}
            {insights.length === 0 && <div className="empty-state">برای این مدت نکته‌ای پیدا نشد؛ یک مدت طولانی‌تر انتخاب کن.</div>}
          </div>
        </div>
      </div>

      {/* دسته‌بندی + کانال + استان */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 18 }}>
        <div className="card">
          <CardHeader title="کدام گروه کالا بیشتر فروخت؟" sub="سهم هر گروه از فروش" />
          <div className="card-bd">
            <Donut slices={cats.map((c, i) => ({ ...c, color: CHART_COLORS[i % CHART_COLORS.length] }))} />
          </div>
        </div>
        <div className="card">
          <CardHeader title="مشتری‌ها از کجا آمدند؟" sub="از موبایل، کامپیوتر، اپلیکیشن یا اینستاگرام؟" />
          <div className="card-bd">
            <RankBars rows={channels} format={(v) => `${num(v)} تومان`} color={(i) => CHART_COLORS[i % CHART_COLORS.length]} />
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              {channels.map((c) => (
                <span className="tag" key={c.name}>{c.name}: {num(c.count ?? 0)} سفارش</span>
              ))}
            </div>
          </div>
        </div>
        <div className="card">
          <CardHeader title="خریداران کجای ایران‌اند؟" sub="بر اساس مبلغ فروش" />
          <div className="card-bd">
            <RankBars rows={provinces} format={(v) => compactToman(v)} color="#3d5a80" />
          </div>
        </div>
      </div>

      {/* محصولات برتر + وضعیت سفارش */}
      <div className="grid-2eq">
        <div className="card">
          <CardHeader
            title="پرفروش‌ترین کالاها"
            sub="کدام کالا پول بیشتری آورد؟"
            right={<button className="btn btn-ghost btn-sm" onClick={() => setView('products')}>همه کالاها <ArrowLeft size={14} /></button>}
          />
          <div className="table-wrap">
            <table className="tbl" style={{ minWidth: 480 }}>
              <thead><tr><th>کالا</th><th>چند تا فروختیم</th><th>درآمد</th></tr></thead>
              <tbody>
                {topProducts.map((r, i) => (
                  <tr key={r.product.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span className="rank-num top">{num(i + 1)}</span>
                        <div>
                          <div className="prod-name">{r.product.name}</div>
                          <div className="prod-meta">{r.product.category}</div>
                        </div>
                      </div>
                    </td>
                    <td className="num">{num(r.qty)}</td>
                    <td className="num">{num(r.revenue)} <span className="muted">تومان</span></td>
                  </tr>
                ))}
                {topProducts.length === 0 && <tr><td colSpan={3} className="empty-state">محصولی در این بازه فروخته نشده است</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <CardHeader title="سفارش‌ها به کجا رسیدند؟" sub="همه سفارش‌های این مدت" right={<Package size={18} style={{ color: '#6f7f73' }} />} />
          <div className="card-bd">
            {statusCounts.map(([st, count]) => {
              const share = cur.length ? (count / cur.length) * 100 : 0;
              return (
                <div className="mini-bar-row" key={st} style={{ gridTemplateColumns: '150px 1fr 110px' }}>
                  <div className="lbl"><StatusPill status={st} /></div>
                  <div className="progress"><i style={{ width: `${share}%`, background: '#0d7a74' }} /></div>
                  <div className="val">{num(count)} <span className="muted" style={{ fontWeight: 500 }}>({share.toFixed(0)}٪)</span></div>
                </div>
              );
            })}
            <div style={{ marginTop: 12, fontSize: 12.5, color: '#6f7f73', lineHeight: 1.8 }}>
              <b style={{ color: '#22302a' }}>{num(cur.length)}</b> سفارش در این بازه ثبت شده؛{' '}
              <b style={{ color: '#2e7d4f' }}>{num(s.orders)}</b> سفارشش تمام شده و در «فروختیم» حساب می‌شود.
              لغوشده‌ها: {num(s.cancelledCount)} و مرجوعی‌ها: {num(s.refundedCount)} سفارش.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export { STATUS_LABELS };
