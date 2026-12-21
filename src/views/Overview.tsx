import { useMemo, useState } from 'react';
import {
  ShoppingCart, Receipt, PiggyBank, Lightbulb, AlertTriangle, Info,
  ArrowLeft, PlugZap, Trophy,
} from 'lucide-react';
import type { Order, Product } from '../lib/types';
import {
  summarize, pctChange, timeSeries, byCategory, groupBy, productRows, type Insight,
} from '../lib/analytics';
import { num, toman, compactToman, toFa } from '../lib/format';
import { AreaChart, RankBars, BLUE_SCALE } from '../components/charts';
import { Delta, CardHeader, Legend } from '../components/ui';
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
  const topProducts = useMemo(() => productRows(cur, catalog).slice(0, 5), [cur, catalog]);

  const statusLine = useMemo(() => {
    const count = (st: string) => cur.filter((o) => o.status === st).length;
    return { completed: count('completed'), processing: count('processing'), refunded: count('refunded') };
  }, [cur]);

  const heroStats = [
    { icon: ShoppingCart, label: 'تعداد سفارش', value: <>{num(s.orders)} <span className="unit">سفارش</span></>, full: num(s.orders), delta: pctChange(s.orders, ps.orders), color: '#12b5a5' },
    { icon: Receipt, label: 'میانگین مبلغ سفارش', value: <>{compactToman(s.aov)} <span className="unit">تومان</span></>, full: toman(s.aov), delta: pctChange(s.aov, ps.aov), color: '#f5a524' },
    { icon: PiggyBank, label: 'سود ناخالص برآوردی', value: <>{compactToman(s.profit)} <span className="unit">تومان</span></>, full: toman(s.profit), delta: pctChange(s.profit, ps.profit), color: '#7a5af8' },
  ];

  return (
    <div className="stack">
      {source === 'demo' && (
        <div className="banner banner-demo">
          <Info size={18} style={{ flexShrink: 0 }} />
          <span>
            <b>حالت نمایشی.</b> داده‌های نمونه (۳۶۵ روز سفارش) نمایش داده می‌شود.
            برای آمار واقعی فروشگاه‌تان، ووکامرس را وصل کنید.
          </span>
          <button className="btn btn-primary btn-sm" style={{ marginInlineStart: 'auto' }} onClick={() => setView('connect')}>
            <PlugZap size={15} /> اتصال ووکامرس
          </button>
        </div>
      )}

      {/* هیر: یک عدد بزرگ، سه شاخص در یک خط */}
      <div className="card hero-card">
        <div className="hero-label">فروش خالص این دوره</div>
        <div className="hero-value" title={toman(s.revenue)}>
          {compactToman(s.revenue)} <span className="unit">تومان</span>
        </div>
        {compare
          ? <Delta value={pctChange(s.revenue, ps.revenue)} />
          : <div className="kpi-foot">مقایسه با دوره قبل خاموش است</div>}

        <div className="hero-stats">
          {heroStats.map((st) => (
            <div className="hero-stat" key={st.label} title={st.full}>
              <div className="k"><st.icon size={16} style={{ color: st.color }} /> {st.label}</div>
              <div className="v">{st.value}</div>
              {compare && <Delta value={st.delta} />}
            </div>
          ))}
        </div>

        <div className="hero-foot">
          وضعیت سفارش‌ها: {num(statusLine.completed)} تکمیل‌شده · {num(statusLine.processing)} در حال آماده‌شدن · {num(statusLine.refunded)} مرجوعی
          {' '}— جزئیات در صفحه سفارش‌ها
        </div>
      </div>

      {/* نمودار اصلی تمام‌عرض */}
      <div className="card bleed">
        <CardHeader
          title="روند فروش"
          sub="فروش خالص در هر بازه؛ خط‌چین یعنی دوره قبل"
          right={
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <Legend items={[{ label: 'دوره جاری', color: '#2b7fff' }, ...(compare ? [{ label: 'دوره قبل', color: '#93a5bb', dashed: true }] : [])]} />
              <div className="segmented">
                {([['day', 'روزانه'], ['week', 'هفتگی'], ['month', 'ماهانه']] as const).map(([v, l]) => (
                  <button key={v} className={g === v ? 'active' : ''} onClick={() => setGranularity(v)}>{l}</button>
                ))}
              </div>
            </div>
          }
        />
        <div className="card-bd">
          <AreaChart points={series} compare={compare} height={330} />
          <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', marginTop: 18, fontSize: 13, color: 'var(--ink-3)' }}>
            <span>تخفیف اعطایی: <b style={{ color: 'var(--ink)' }}>{toman(s.discount)}</b></span>
            <span>مرجوعی: <b style={{ color: 'var(--red)' }}>{num(s.refundedCount)} سفارش</b></span>
            <span>اقلام فروخته‌شده: <b style={{ color: 'var(--ink)' }}>{num(s.itemsSold)} عدد</b></span>
          </div>
        </div>
      </div>

      {/* بینش‌ها + دسته‌بندی */}
      <div className="grid-2eq">
        <div className="card card-flat">
          <CardHeader title="بینش‌های مهم" sub="مهم‌ترین اتفاق‌های این دوره" right={<Lightbulb size={20} style={{ color: '#f5a524' }} />} />
          <div className="card-bd" style={{ paddingTop: 4 }}>
            {insights.map((ins, i) => (
              <div className="insight" key={i}>
                <div className={`insight-icon ${ins.tone}`}>
                  {ins.tone === 'positive' ? <Trophy size={19} /> : ins.tone === 'warning' ? <AlertTriangle size={19} /> : <Info size={19} />}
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

        <div className="card">
          <CardHeader title="فروش بر اساس دسته‌بندی" sub="سهم هر دسته از فروش" />
          <div className="card-bd" style={{ paddingTop: 18 }}>
            <div className="stack-bar" style={{ marginBottom: 8 }}>
              {cats.map((c, i) => (
                <span key={c.name} title={`${c.name}: ${c.share.toFixed(1)}٪`} style={{ width: `${c.share}%`, background: BLUE_SCALE[i % BLUE_SCALE.length] }} />
              ))}
            </div>
            {cats.map((c, i) => (
              <div className="clean-row" key={c.name}>
                <span className="dot" style={{ background: BLUE_SCALE[i % BLUE_SCALE.length] }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="prod-name">{c.name}</div>
                  <div className="prod-meta">{compactToman(c.value)} تومان</div>
                </div>
                <b>{toFa(c.share.toFixed(1).replace('.', '٫'))}٪</b>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* کانال‌ها + پرفروش‌ترین‌ها */}
      <div className="grid-2eq">
        <div className="card">
          <CardHeader title="کانال‌های فروش" sub="سفارش از کدام کانال آمده است" />
          <div className="card-bd" style={{ paddingTop: 14 }}>
            <RankBars rows={channels} format={(v) => `${compactToman(v)} تومان`} color={(i) => (i === 0 ? '#0a6cff' : 'var(--border-strong)')} />
            <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
              {channels.map((c) => (
                <span className="tag" key={c.name}>{c.name}: {num(c.count ?? 0)} سفارش</span>
              ))}
            </div>
          </div>
        </div>

        <div className="card">
          <CardHeader
            title="پرفروش‌ترین کالاها"
            sub="بر اساس درآمد در این دوره"
            right={<button className="btn btn-ghost btn-sm" onClick={() => setView('products')}>مشاهده همه <ArrowLeft size={14} /></button>}
          />
          <div className="card-bd" style={{ paddingTop: 6 }}>
            {topProducts.map((r, i) => (
              <div className="clean-row" key={r.product.id}>
                <span className={`rank-num ${i === 0 ? 'top' : ''}`}>{num(i + 1)}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="prod-name" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.product.name}</div>
                  <div className="prod-meta">{r.product.category} · {num(r.qty)} عدد فروخته شد</div>
                </div>
                <div style={{ fontWeight: 900, fontSize: 15, whiteSpace: 'nowrap' }}>
                  {compactToman(r.revenue)} <span style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 600 }}>تومان</span>
                </div>
              </div>
            ))}
            {topProducts.length === 0 && <div className="empty-state">کالایی در این بازه فروخته نشده است</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
