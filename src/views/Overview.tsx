import { useMemo, useState } from 'react';
import { TrendingDown, TrendingUp, Minus, ArrowLeft, Target, BellRing } from 'lucide-react';
import type { Order, Product } from '../lib/types';
import {
  summarize, pctChange, timeSeries, byCategory, groupBy, productRows, type Insight,
} from '../lib/analytics';
import { num, toman, compactToman, toFa, faPercent, pct as pctFmt } from '../lib/format';
import { monthlyTarget, buildAlerts } from '../lib/expansion';
import { faShortDate } from '../lib/jalali';
import { AreaChart, RankBars, BLUE_SCALE } from '../components/charts';
import type { View } from '../components/TopNav';

interface Props {
  cur: Order[];
  prev: Order[];
  from: number;
  to: number;
  compare: boolean;
  catalog: Product[];
  all: Order[];
  insights: Insight[];
  source: 'demo' | 'woocommerce' | 'csv';
  autoGranularity: 'day' | 'week' | 'month';
  setView: (v: View) => void;
}

function DeltaLine({ value }: { value: number }) {
  const up = value > 0.05;
  const down = value < -0.05;
  const Icon = up ? TrendingUp : down ? TrendingDown : Minus;
  const cls = up ? 'up' : down ? 'down' : 'flat';
  return (
    <span className={`delta ${cls}`}>
      <Icon size={13} strokeWidth={2.5} /> {pctFmt(value)}
    </span>
  );
}

export default function Overview({ cur, prev, from, to, compare, catalog, all, insights, source, autoGranularity, setView }: Props) {
  const [granularity, setGranularity] = useState<'day' | 'week' | 'month' | null>(null);
  const g = granularity ?? autoGranularity;

  const s = useMemo(() => summarize(cur), [cur]);
  const ps = useMemo(() => summarize(prev), [prev]);
  const series = useMemo(() => timeSeries(cur, prev, from, to, g), [cur, prev, from, to, g]);
  const cats = useMemo(() => byCategory(cur), [cur]);
  const channels = useMemo(() => groupBy(cur, (o) => o.channel), [cur]);
  const topProducts = useMemo(() => productRows(cur, catalog).slice(0, 5), [cur, catalog]);
  const target = useMemo(() => monthlyTarget(all, to), [all, to]);
  const alerts = useMemo(
    () => buildAlerts({ cur, prev, all, catalog, days: Math.max(1, Math.round((to - from) / 86400000)) }),
    [cur, prev, all, catalog, from, to],
  );

  const trio = [
    { label: 'تعداد سفارش', value: num(s.orders), unit: 'سفارش', delta: pctChange(s.orders, ps.orders), full: num(s.orders) },
    { label: 'میانگین مبلغ سفارش', value: compactToman(s.aov), unit: 'تومان', delta: pctChange(s.aov, ps.aov), full: toman(s.aov) },
    { label: 'سود ناخالص', value: compactToman(s.profit), unit: 'تومان', delta: pctChange(s.profit, ps.profit), full: toman(s.profit) },
  ];

  return (
    <div className="overview-flow">
      {source === 'demo' && (
        <div className="demo-note">
          <span>
            حالت نمایشی — الان داده نمونه می‌بینی.
            برای آمار واقعی، <button className="link-btn" onClick={() => setView('connect')}>فروشگاه‌ات را وصل کن</button>
          </span>
        </div>
      )}

      {/* یک نگاه: فقط چند عدد کلیدی */}
      <section className="hero-block">
        <div className="eyebrow">فروش خالص · {faShortDate(from)} تا {faShortDate(to)}</div>
        <div className="giant-num" title={toman(s.revenue)}>
          {compactToman(s.revenue)} <span className="unit">تومان</span>
        </div>
        <div className="hero-delta-line">
          {compare ? (
            <>
              <DeltaLine value={pctChange(s.revenue, ps.revenue)} />
              <span className="muted-text">نسبت به دوره قبل</span>
            </>
          ) : (
            <span className="muted-text">مقایسه با دوره قبل خاموش است</span>
          )}
        </div>

        <div className="kpi-trio">
          {trio.map((t) => (
            <div className="trio-item" key={t.label} title={t.full}>
              <div className="t-label">{t.label}</div>
              <div className="t-value">{t.value} <span className="unit">{t.unit}</span></div>
              {compare && <DeltaLine value={t.delta} />}
            </div>
          ))}
        </div>
      </section>

      {/* هدف ماهانه و هشدارها */}
      <section className="section">
        <div className="section-hd">
          <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Target size={16} /> هدف {target.monthLabel}</h3>
          <button className="link-btn" onClick={() => setView('control')}>مشاهده در اتاق کنترل</button>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, fontSize: 14.5 }}>
          <span>تا امروز <b>{compactToman(target.monthToDate)} تومان</b> از هدف {compactToman(target.target)} تومان</span>
          <span style={{ fontWeight: 800 }}>{faPercent(Math.min(999, target.progressPct))}</span>
        </div>
        <div className="progress" style={{ height: 10, marginTop: 10 }}>
          <i style={{ width: `${Math.min(100, target.progressPct)}%`, background: target.progressPct >= 100 ? 'var(--green)' : 'var(--primary)' }} />
        </div>
        <p className="muted-text" style={{ fontSize: 13, marginTop: 10 }}>
          {target.progressPct >= 100 ? 'هدف ماه محقق شده است؛ آفرین.' : <>روزی <b style={{ color: 'var(--ink)' }}>{compactToman(target.requiredPerDay)} تومان</b> لازم است تا به هدف برسید ({num(target.remainingDays)} روز مانده).</>}
          {alerts.length > 0 && (
            <> <BellRing size={13} style={{ verticalAlign: -2, color: 'var(--red)' }} /> <b style={{ color: 'var(--red)' }}>{num(alerts.length)} هشدار فعال</b> — {alerts[0].title}</>
          )}
        </p>
      </section>

      {/* نمودار روند — بدون قاب کارت */}
      <section className="section">
        <div className="section-hd">
          <h3>روند فروش</h3>
          <span className="section-sub">فروش خالص؛ خط‌چین یعنی دوره قبل</span>
          <div className="tabs-underline">
            {([['day', 'روزانه'], ['week', 'هفتگی'], ['month', 'ماهانه']] as const).map(([v, l]) => (
              <button key={v} className={g === v ? 'active' : ''} onClick={() => setGranularity(v)}>{l}</button>
            ))}
          </div>
        </div>
        <AreaChart points={series} compare={compare} height={300} />
        <div className="section-foot">
          <span>تخفیف اعطایی: <b>{toman(s.discount)}</b></span>
          <span>مرجوعی: <b>{num(s.refundedCount)} سفارش</b></span>
          <span>اقلام فروخته‌شده: <b>{num(s.itemsSold)} عدد</b></span>
        </div>
      </section>

      {/* بینش‌ها */}
      <section className="section">
        <div className="section-hd">
          <h3>بینش‌های مهم</h3>
          <span className="section-sub">مهم‌ترین اتفاق‌های این دوره</span>
        </div>
        {insights.map((ins, i) => (
          <div className="insight-row" key={i}>
            <span className={`insight-dot ${ins.tone}`} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="insight-title">{ins.title}</div>
              <p className="insight-body">{ins.body}</p>
            </div>
            {ins.metric && (
              <span className={`insight-metric ${ins.tone}`}>{ins.metric}</span>
            )}
          </div>
        ))}
        {insights.length === 0 && <p className="muted-text" style={{ padding: '12px 0' }}>برای این بازه نکته کافی برای نمایش وجود ندارد؛ بازه بزرگ‌تری انتخاب کنید.</p>}
      </section>

      {/* دسته‌بندی و کانال‌ها کنار هم */}
      <section className="section">
        <div className="two-col">
          <div>
            <div className="section-hd" style={{ marginBottom: 16 }}>
              <h3>فروش بر اساس دسته‌بندی</h3>
            </div>
            <div className="stack-bar" style={{ marginBottom: 10 }}>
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

          <div>
            <div className="section-hd" style={{ marginBottom: 16 }}>
              <h3>کانال‌های فروش</h3>
            </div>
            <RankBars
              rows={channels.map((c) => ({ name: c.name, value: c.value, sub: `${num(c.count ?? 0)} سفارش` }))}
              format={(v) => `${compactToman(v)} تومان`}
              color={(i) => (i === 0 ? '#0071e3' : 'var(--border-strong)')}
            />
          </div>
        </div>
      </section>

      {/* پرفروش‌ترین‌ها */}
      <section className="section">
        <div className="section-hd">
          <h3>پرفروش‌ترین کالاها</h3>
          <span className="section-sub">بر اساس درآمد</span>
          <button className="link-btn" style={{ marginInlineStart: 'auto' }} onClick={() => setView('products')}>
            مشاهده همه کالاها <ArrowLeft size={15} />
          </button>
        </div>
        {topProducts.map((r, i) => (
          <div className="clean-row" key={r.product.id}>
            <span className={`rank-num ${i === 0 ? 'top' : ''}`}>{num(i + 1)}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="prod-name" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.product.name}</div>
              <div className="prod-meta">{r.product.category} · {num(r.qty)} عدد فروخته شد</div>
            </div>
            <div style={{ fontWeight: 800, fontSize: 16, whiteSpace: 'nowrap' }}>
              {compactToman(r.revenue)} <span style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>تومان</span>
            </div>
          </div>
        ))}
        {topProducts.length === 0 && <p className="muted-text" style={{ padding: '12px 0' }}>کالایی در این بازه فروخته نشده است</p>}
      </section>
    </div>
  );
}
