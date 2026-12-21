import { useMemo } from 'react';
import { Users, UserPlus, Repeat2, MapPin, Crown } from 'lucide-react';
import type { Order } from '../lib/types';
import { summarize, groupBy, topCustomers } from '../lib/analytics';
import { num, toman, compactToman } from '../lib/format';
import { faDate } from '../lib/jalali';
import { RankBars, Donut, CHART_COLORS } from '../components/charts';
import { CardHeader, avatarColor, initials } from '../components/ui';

export default function CustomersView({ cur, all }: { cur: Order[]; all: Order[] }) {
  const s = useMemo(() => summarize(cur), [cur]);
  const provinces = useMemo(() => groupBy(cur, (o) => o.province).slice(0, 10), [cur]);
  const top = useMemo(() => topCustomers(cur).slice(0, 12), [cur]);

  const segments = useMemo(() => {
    const counted = cur.filter((o) => o.status === 'completed' || o.status === 'processing');
    const fresh = counted.filter((o) => o.customerType === 'new');
    const returning = counted.filter((o) => o.customerType === 'returning');
    const rev = (arr: Order[]) => arr.reduce((sum, o) => sum + o.total, 0);
    return [
      { key: 'new', label: 'مشتری جدید', orders: fresh.length, revenue: rev(fresh), aov: fresh.length ? rev(fresh) / fresh.length : 0 },
      { key: 'returning', label: 'مشتری بازگشتی', orders: returning.length, revenue: rev(returning), aov: returning.length ? rev(returning) / returning.length : 0 },
    ];
  }, [cur]);

  const freq = useMemo(() => {
    const map = new Map<number, number>();
    for (const o of all.filter((x) => x.status === 'completed' || x.status === 'processing')) {
      map.set(o.customerId, (map.get(o.customerId) ?? 0) + 1);
    }
    const buckets = [
      { name: '۱ سفارش', n: 0 }, { name: '۲ سفارش', n: 0 }, { name: '۳ سفارش', n: 0 }, { name: '۴ تا ۶ سفارش', n: 0 }, { name: '۷+ سفارش', n: 0 },
    ];
    for (const c of map.values()) {
      if (c === 1) buckets[0].n++;
      else if (c === 2) buckets[1].n++;
      else if (c === 3) buckets[2].n++;
      else if (c <= 6) buckets[3].n++;
      else buckets[4].n++;
    }
    return buckets;
  }, [all]);

  const stats = [
    { icon: Users, label: 'مشتری یکتا در دوره', value: num(s.uniqueCustomers), sub: 'خریداران سفارش نهایی‌شده' },
    { icon: UserPlus, label: 'مشتری جدید', value: num(s.newCustomers), sub: `سفارش اول: ${s.orders ? ((s.newCustomers / s.orders) * 100).toFixed(0) : 0}٪ کل سفارش‌ها` },
    { icon: Repeat2, label: 'نرخ خرید مجدد', value: `${s.repeatRate.toFixed(0)}٪`, sub: 'سهم سفارش‌های مشتری بازگشتی' },
    { icon: Crown, label: 'ارزشمندترین مشتری دوره', value: top[0] ? compactToman(top[0].spent) : '—', sub: top[0] ? `${top[0].name} · ${num(top[0].orders)} سفارش` : '' },
  ];

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', marginBottom: 0 }}>
        {stats.map((st) => (
          <div className="card kpi-card" key={st.label}>
            <div className="kpi-label"><st.icon size={15} style={{ color: '#635bff' }} /> {st.label}</div>
            <div className="kpi-value" style={{ fontSize: 22 }}>{st.value}</div>
            <div className="kpi-foot">{st.sub}</div>
          </div>
        ))}
      </div>

      <div className="grid-2eq">
        <div className="card">
          <CardHeader title="مشتری جدید در برابر بازگشتی" sub="مبلغ فروش هر بخش و میانگین سفارش آن‌ها" />
          <div className="card-bd">
            <Donut slices={segments.map((sg, i) => ({ name: sg.label, share: sg.orders, value: sg.revenue, color: CHART_COLORS[i] }))} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 16 }}>
              {segments.map((sg) => (
                <div key={sg.key} style={{ background: '#f8f9fb', border: '1px solid #eef0f3', borderRadius: 11, padding: '12px 14px' }}>
                  <div style={{ fontSize: 12, color: '#697386', fontWeight: 600 }}>{sg.label}</div>
                  <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>{toman(sg.revenue)}</div>
                  <div style={{ fontSize: 12, color: '#697386' }}>
                    {num(sg.orders)} سفارش · میانگین {compactToman(sg.aov)} تومان
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card">
          <CardHeader title="توزیع تعداد سفارش مشتریان" sub="کل تاریخچه (همه دوره‌های موجود) — شاخص وفاداری" />
          <div className="card-bd">
            <RankBars rows={freq.map((f) => ({ name: f.name, value: f.n }))} format={(v) => `${num(v)} نفر`} color="#0aa08c" />
            <p style={{ fontSize: 12.5, color: '#697386', marginTop: 10, lineHeight: 1.8 }}>
              مشتریان با ۳ سفارش و بیشتر، مشتریان وفادار محسوب می‌شوند؛ سهم مبلغ خرید آن‌ها معمولاً نامتناسب با تعدادشان بالاست.
            </p>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <CardHeader title="برترین مشتریان این دوره" sub="بر اساس مجموع مبلغ خرید" right={<Crown size={18} style={{ color: '#e8a13a' }} />} />
          <div className="table-wrap">
            <table className="tbl" style={{ minWidth: 520 }}>
              <thead><tr><th>مشتری</th><th>استان</th><th>سفارش</th><th>مجموع خرید</th><th>آخرین خرید</th></tr></thead>
              <tbody>
                {top.map((c, i) => (
                  <tr key={c.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span className="avatar-sm" style={{ background: `${avatarColor(c.id)}22`, color: avatarColor(c.id) }}>{initials(c.name)}</span>
                        <div>
                          <div className="prod-name">{c.name}</div>
                          <div className="prod-meta">{c.type === 'returning' ? 'مشتری بازگشتی' : 'مشتری جدید'}</div>
                        </div>
                        {i === 0 && <span className="tag warn">پردرآمدترین</span>}
                      </div>
                    </td>
                    <td><span className="muted" style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 4 }}><MapPin size={13} />{c.province}</span></td>
                    <td className="num">{num(c.orders)}</td>
                    <td className="num">{num(c.spent)} <span className="muted">تومان</span></td>
                    <td className="muted" style={{ fontSize: 12.5 }}>{faDate(c.lastTs, { short: true })}</td>
                  </tr>
                ))}
                {top.length === 0 && <tr><td colSpan={5} className="empty-state">مشتری‌ای در این بازه نیست</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <CardHeader title="فروش به تفکیک استان" sub="۱۰ استان برتر دوره جاری" />
          <div className="card-bd">
            <RankBars rows={provinces.map((p) => ({ name: p.name, value: p.value, sub: `${num(p.count ?? 0)} سفارش` }))} format={(v) => compactToman(v)} color="#3a86d5" />
          </div>
        </div>
      </div>
    </div>
  );
}
