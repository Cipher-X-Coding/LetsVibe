import { useMemo, useState } from 'react';
import { CreditCard, Truck, BadgePercent, RotateCcw, Clock3 } from 'lucide-react';
import type { Order } from '../lib/types';
import { summarize, timeSeries, groupBy, hourlyPattern, weekdayPattern } from '../lib/analytics';
import { num, toman, compactToman, toFa } from '../lib/format';
import { AreaChart, RankBars, CHART_COLORS } from '../components/charts';
import { CardHeader, Legend } from '../components/ui';

interface Props {
  cur: Order[];
  prev: Order[];
  from: number;
  to: number;
  compare: boolean;
  autoGranularity: 'day' | 'week' | 'month';
}

export default function Sales({ cur, prev, from, to, compare, autoGranularity }: Props) {
  const [metric, setMetric] = useState<'revenue' | 'orders'>('revenue');
  const s = useMemo(() => summarize(cur), [cur]);
  const series = useMemo(() => timeSeries(cur, prev, from, to, autoGranularity), [cur, prev, from, to, autoGranularity]);
  const payments = useMemo(() => groupBy(cur, (o) => o.payment), [cur]);
  const hours = useMemo(() => hourlyPattern(cur), [cur]);
  const weekdays = useMemo(() => weekdayPattern(cur), [cur]);
  const maxHour = Math.max(...hours.map((h) => h.orders), 1);

  // ساعت/روز هفته: هییت‌مپ ۷×۲۴
  const heat = useMemo(() => {
    const days = [6, 0, 1, 2, 3, 4, 5]; // شنبه تا جمعه
    const names = ['شنبه', 'یک‌شنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];
    const grid: number[][] = days.map(() => Array(24).fill(0));
    const counted = cur.filter((o) => o.status === 'completed' || o.status === 'processing');
    for (const o of counted) {
      const row = days.indexOf(new Date(o.ts).getDay());
      grid[row][new Date(o.ts).getHours()]++;
    }
    const m = Math.max(...grid.flat(), 1);
    return { names, grid, max: m };
  }, [cur]);

  const coupons = useMemo(() => {
    const m = new Map<string, { count: number; discount: number }>();
    for (const o of cur) {
      if (!o.coupon) continue;
      const e = m.get(o.coupon) ?? { count: 0, discount: 0 };
      e.count++; e.discount += o.discount;
      m.set(o.coupon, e);
    }
    return [...m.entries()].map(([name, e]) => ({ name, ...e })).sort((a, b) => b.discount - a.discount).slice(0, 6);
  }, [cur]);

  const stats = [
    { icon: BadgePercent, label: 'مجموع تخفیف‌ها', value: toman(s.discount), sub: s.gross ? `${((s.discount / Math.max(1, s.gross)) * 100).toFixed(1)}٪ از فروش ناخالص` : '' },
    { icon: Truck, label: 'هزینه ارسال دریافتی', value: toman(s.shipping), sub: `${num(s.orders)} سفارش مشمول ارسال` },
    { icon: RotateCcw, label: 'مرجوعی و استرداد', value: `${num(s.refundedCount)} سفارش`, sub: toman(s.refundedAmount) },
    { icon: CreditCard, label: 'فروش قبل از تخفیف', value: toman(s.gross), sub: 'بدون احتساب هزینه ارسال' },
  ];

  return (
    <div className="stack">
      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', marginBottom: 0 }}>
        {stats.map((st) => (
          <div className="card kpi-card" key={st.label}>
            <div className="kpi-label"><st.icon size={15} style={{ color: 'var(--primary)' }} /> {st.label}</div>
            <div className="kpi-value" style={{ fontSize: 20 }}>{st.value}</div>
            <div className="kpi-foot">{st.sub}</div>
          </div>
        ))}
      </div>

      <div className="card">
        <CardHeader
          title="روند فروش و سفارش‌ها"
          sub="نمودار بین مبلغ فروش و تعداد سفارش جابه‌جا می‌شود"
          right={
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <Legend items={[{ label: 'دوره جاری', color: 'var(--primary)' }, ...(compare ? [{ label: 'دوره قبل', color: '#a8b3a2', dashed: true }] : [])]} />
              <div className="segmented">
                <button className={metric === 'revenue' ? 'active' : ''} onClick={() => setMetric('revenue')}>مبلغ فروش</button>
                <button className={metric === 'orders' ? 'active' : ''} onClick={() => setMetric('orders')}>تعداد سفارش</button>
              </div>
            </div>
          }
        />
        <div className="card-bd"><AreaChart points={series} compare={compare} metric={metric} height={300} /></div>
      </div>

      <div className="grid-2eq">
        <div className="card">
          <CardHeader title="ساعت‌های اوج خرید" sub="توزیع سفارش‌ها در ساعت‌های مختلف روز" right={<Clock3 size={18} style={{ color: 'var(--ink-3)' }} />} />
          <div className="card-bd">
            <div style={{ height: 150, display: 'flex', alignItems: 'flex-end', gap: 2, direction: 'ltr' }}>
              {hours.map((h) => (
                <div key={h.hour} title={`${toFa(h.hour)}:۰۰ — ${num(h.orders)} سفارش`}
                  style={{
                    flex: 1,
                    height: `${Math.max(3, (h.orders / maxHour) * 100)}%`,
                    background: h.orders === maxHour ? 'var(--primary)' : '#b9d9d2',
                    borderRadius: '3px 3px 0 0',
                    transition: 'height .4s',
                  }} />
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--ink-4)', marginTop: 6, direction: 'ltr' }}>
              <span>00</span><span>06</span><span>12</span><span>18</span><span>23</span>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 10, lineHeight: 1.8 }}>
              اوج سفارش‌ها ساعت <b style={{ color: 'var(--ink)' }}>{toFa(hours.reduce((b, h) => (h.orders > hours[b].orders ? h.hour : b), 0))}:۰۰</b> است؛
              کمپین‌ها و پیامک یادآوری را یکی دو ساعت قبل از این ساعت (حدود ۱۸ تا ۲۰) ارسال کنید.
            </p>
          </div>
        </div>

        <div className="card">
          <CardHeader title="فروش بر اساس روز هفته" sub="شنبه تا جمعه" />
          <div className="card-bd">
            <RankBars rows={weekdays.map((w) => ({ name: w.name, value: w.revenue }))} format={(v) => compactToman(v)} color="#12b5a5" />
          </div>
        </div>
      </div>

      <div className="card">
        <CardHeader title="نقشه خرید هفته و ساعت" sub="رنگ پررنگ‌تر یعنی سفارش بیشتر (شنبه تا جمعه، ساعت ۰ تا ۲۳)" />
        <div className="card-bd">
          <div className="heat-scroll"><div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 540 }}>
            {heat.names.map((name, r) => (
              <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 64, fontSize: 12, color: 'var(--ink-2)', fontWeight: 600, flexShrink: 0 }}>{name}</span>
                <div className="heat" style={{ flex: 1 }}>
                  {heat.grid[r].map((v, c) => (
                    <i key={c} title={`${name} ساعت ${toFa(c)} — ${num(v)} سفارش`}
                      style={{ background: v === 0 ? 'var(--card-soft)' : `rgba(13,122,116,${0.15 + (v / heat.max) * 0.85})` }} />
                  ))}
                </div>
              </div>
            ))}
          </div>
          </div>
          <div className="heat-labels" style={{ marginInlineStart: 74 }}>
            <span>00</span><span>04</span><span>08</span><span>12</span><span>16</span><span>20</span><span>23</span>
          </div>
        </div>
      </div>

      <div className="grid-2eq">
        <div className="card">
          <CardHeader title="روش‌های پرداخت" sub="سهم هر روش از مبلغ فروش" />
          <div className="card-bd">
            <RankBars rows={payments} format={(v) => `${compactToman(v)} تومان`} color={(i) => CHART_COLORS[i % CHART_COLORS.length]} />
          </div>
        </div>
        <div className="card">
          <CardHeader title="کدهای تخفیف پراستفاده" sub="بر اساس مجموع تخفیف اعطایی" />
          <div className="card-bd">
            {coupons.map((c) => (
              <div className="mini-bar-row" key={c.name} style={{ gridTemplateColumns: '130px 1fr 150px' }}>
                <div className="lbl" style={{ direction: 'ltr', textAlign: 'right', fontFamily: 'ui-monospace,monospace' }}>{c.name}</div>
                <div className="progress"><i style={{ width: `${coupons[0] ? (c.discount / coupons[0].discount) * 100 : 0}%`, background: '#f5a524' }} /></div>
                <div className="val" style={{ fontSize: 12 }}>{num(c.count)} بار · {compactToman(c.discount)}</div>
              </div>
            ))}
            {coupons.length === 0 && <div className="empty-state">در این دوره کد تخفیفی استفاده نشده است</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
