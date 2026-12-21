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
      label: 'فروش خالص',
      icon: Banknote,
      value: <>{compactToman(s.revenue)} <span className="unit">تومان</span></>,
      full: toman(s.revenue),
      delta: pctChange(s.revenue, ps.revenue),
      spark: series.map((p) => p.revenue),
      color: 'var(--primary)',
    },
    {
      label: 'تعداد سفارش',
      icon: ShoppingCart,
      value: <>{num(s.orders)} <span className="unit">سفارش</span></>,
      full: num(s.orders),
      delta: pctChange(s.orders, ps.orders),
      spark: series.map((p) => p.orders),
      color: '#12b5a5',
    },
    {
      label: 'میانگین مبلغ سفارش',
      icon: Receipt,
      value: <>{compactToman(s.aov)} <span className="unit">تومان</span></>,
      full: toman(s.aov),
      delta: pctChange(s.aov, ps.aov),
      spark: series.map((p) => (p.orders ? p.revenue / p.orders : 0)),
      color: '#f5a524',
    },
    {
      label: 'سود ناخالص',
      icon: PiggyBank,
      value: <>{compactToman(s.profit)} <span className="unit">تومان</span></>,
      full: toman(s.profit),
      delta: pctChange(s.profit, ps.profit),
      spark: series.map((p) => p.revenue * 0.32),
      color: '#f0643c',
    },
  ];

  return (
    <div className="stack" style={{ gap: 18 }}>
      {source === 'demo' && (
        <div className="banner banner-demo">
          <Info size={18} style={{ flexShrink: 0 }} />
          <span>
            <b>حالت نمایشی فعال است.</b> دیتای زیر نمونه واقعی‌نما (۳۶۵ روز سفارش) است تا ساختار گزارش مشخص شود.
            برای مشاهده فروش واقعی فروشگاه‌تان، ووکامرس را وصل کنید.
          </span>
          <button className="btn btn-primary btn-sm" style={{ marginInlineStart: 'auto' }} onClick={() => setView('connect')}>
            <PlugZap size={15} /> اتصال ووکامرس
          </button>
        </div>
      )}

      {/* KPIها */}
      <div className="kpi-grid" style={{ marginBottom: 0 }}>
        {kpis.map((k) => (
          <div className="card kpi-card" key={k.label} title={k.full}>
            <div className="kpi-label"><k.icon size={15} style={{ color: k.color }} /> {k.label}</div>
            <div className="kpi-value">{k.value}</div>
            {compare ? <Delta value={k.delta} /> : <div className="kpi-foot">مقایسه با دوره قبل خاموش است</div>}
            <div className="kpi-spark" dir="ltr"><Sparkline values={k.spark} color={k.color} height={34} /></div>
          </div>
        ))}
      </div>

      {/* نمودار اصلی + بینش */}
      <div className="grid-2">
        <div className="card card-arch">
          <CardHeader
            title="روند فروش"
            sub="فروش خالص؛ خط‌چین یعنی دوره قبل"
            right={
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <Legend items={[{ label: 'دوره جاری', color: 'var(--primary)' }, ...(compare ? [{ label: 'دوره قبل', color: '#a8b3a2', dashed: true }] : [])]} />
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
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 12, fontSize: 12.5, color: 'var(--ink-3)' }}>
              <span>مجموع فروش دوره: <b style={{ color: 'var(--ink)' }}>{toman(s.revenue)}</b></span>
              <span>تخفیف اعطایی: <b style={{ color: 'var(--ink)' }}>{toman(s.discount)}</b></span>
              <span>مرجوعی: <b style={{ color: 'var(--red)' }}>{num(s.refundedCount)} سفارش</b></span>
            </div>
          </div>
        </div>

        <div className="card">
          <CardHeader title="بینش‌های مهم" sub="مهم‌ترین اتفاق‌های این دوره، خودکار استخراج شده‌اند" right={<Lightbulb size={18} style={{ color: '#f5a524' }} />} />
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
                {ins.metric && <span className="metric" style={{ color: ins.tone === 'warning' ? 'var(--red)' : ins.tone === 'positive' ? 'var(--green)' : 'var(--primary)' }}>{ins.metric}</span>}
              </div>
            ))}
            {insights.length === 0 && <div className="empty-state">برای این بازه نکته کافی برای نمایش وجود ندارد؛ بازه بزرگ‌تری انتخاب کنید.</div>}
          </div>
        </div>
      </div>

      {/* دسته‌بندی + کانال + استان */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 18 }}>
        <div className="card">
          <CardHeader title="فروش بر اساس دسته‌بندی" sub="سهم هر دسته از فروش" />
          <div className="card-bd">
            <Donut slices={cats.map((c, i) => ({ ...c, color: CHART_COLORS[i % CHART_COLORS.length] }))} />
          </div>
        </div>
        <div className="card">
          <CardHeader title="کانال‌های فروش" sub="سفارش از کدام کانال آمده است" />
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
          <CardHeader title="برترین استان‌ها" sub="بر اساس مبلغ فروش" />
          <div className="card-bd">
            <RankBars rows={provinces} format={(v) => compactToman(v)} color="#2b7fff" />
          </div>
        </div>
      </div>

      {/* محصولات برتر + وضعیت سفارش */}
      <div className="grid-2eq">
        <div className="card">
          <CardHeader
            title="پرفروش‌ترین کالاها"
            sub="بر اساس درآمد در این دوره"
            right={<button className="btn btn-ghost btn-sm" onClick={() => setView('products')}>مشاهده همه <ArrowLeft size={14} /></button>}
          />
          <div className="table-wrap">
            <table className="tbl" style={{ minWidth: 480 }}>
              <thead><tr><th>کالا</th><th>تعداد فروش</th><th>درآمد</th></tr></thead>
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
          <CardHeader title="وضعیت سفارش‌ها" sub="توزیع همه سفارش‌های این دوره" right={<Package size={18} style={{ color: 'var(--ink-3)' }} />} />
          <div className="card-bd">
            {statusCounts.map(([st, count]) => {
              const share = cur.length ? (count / cur.length) * 100 : 0;
              return (
                <div className="mini-bar-row" key={st} style={{ gridTemplateColumns: '150px 1fr 110px' }}>
                  <div className="lbl"><StatusPill status={st} /></div>
                  <div className="progress"><i style={{ width: `${share}%`, background: 'var(--primary)' }} /></div>
                  <div className="val">{num(count)} <span className="muted" style={{ fontWeight: 500 }}>({share.toFixed(0)}٪)</span></div>
                </div>
              );
            })}
            <div style={{ marginTop: 12, fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.8 }}>
              <b style={{ color: 'var(--ink)' }}>{num(cur.length)}</b> سفارش در این بازه ثبت شده؛{' '}
              <b style={{ color: 'var(--green)' }}>{num(s.orders)}</b> سفارش آن نهایی شده و در فروش خالص شمرده می‌شود.
              لغوشده‌ها: {num(s.cancelledCount)} و مرجوعی‌ها: {num(s.refundedCount)} سفارش.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export { STATUS_LABELS };
