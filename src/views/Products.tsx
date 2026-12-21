import { useMemo, useState } from 'react';
import { Search, Star, Download, AlertTriangle, Smartphone, Shirt, Lamp, Sparkles, BookOpen, Dumbbell, Package } from 'lucide-react';
import type { Order, Product } from '../lib/types';
import { productRows, byCategory } from '../lib/analytics';
import { num, toman, compactToman } from '../lib/format';
import { CardHeader } from '../components/ui';
import { exportProductsCsv } from '../lib/export';
import { CHART_COLORS } from '../components/charts';

const CAT_ICON: Record<string, typeof Package> = {
  'موبایل و دیجیتال': Smartphone,
  'پوشاک و کفش': Shirt,
  'خانه و آشپزخانه': Lamp,
  'زیبایی و سلامت': Sparkles,
  'کتاب و سرگرمی': BookOpen,
  'ورزش و سفر': Dumbbell,
};
const CAT_BG: Record<string, string> = {
  'موبایل و دیجیتال': '#e8f0fd',
  'پوشاک و کفش': '#fdecec',
  'خانه و آشپزخانه': '#fdf1d7',
  'زیبایی و سلامت': '#f6e8f5',
  'کتاب و سرگرمی': '#e5f4ee',
  'ورزش و سفر': '#e8f5ec',
};

type SortKey = 'revenue' | 'qty' | 'marginRate' | 'stock';

export default function ProductsView({ cur, catalog }: { cur: Order[]; catalog: Product[] }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('revenue');
  const [onlyLowStock, setOnlyLowStock] = useState(false);

  const rows = useMemo(() => {
    let r = productRows(cur, catalog);
    if (q.trim()) {
      const needle = q.trim();
      r = r.filter((x) => x.product.name.includes(needle) || x.product.category.includes(needle) || x.product.brand.includes(needle));
    }
    if (onlyLowStock) r = r.filter((x) => x.product.stock < 20);
    return [...r].sort((a, b) => {
      if (sort === 'revenue') return b.revenue - a.revenue;
      if (sort === 'qty') return b.qty - a.qty;
      if (sort === 'marginRate') return b.marginRate - a.marginRate;
      return a.product.stock - b.product.stock;
    });
  }, [cur, catalog, q, sort, onlyLowStock]);

  const cats = useMemo(() => byCategory(cur), [cur]);
  const lowStock = useMemo(() => productRows(cur, catalog).filter((r) => r.product.stock < 20), [cur, catalog]);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 14 }}>
        {cats.map((c, i) => (
          <div className="card" key={c.name} style={{ padding: '14px 18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13, fontWeight: 700 }}>
              <i style={{ width: 10, height: 10, borderRadius: 3, background: CHART_COLORS[i % CHART_COLORS.length], display: 'inline-block' }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
            </div>
            <div style={{ fontSize: 19, fontWeight: 800, marginTop: 6 }}>{compactToman(c.value)} <span style={{ fontSize: 12, color: '#697386' }}>تومان</span></div>
            <div style={{ fontSize: 12, color: '#697386' }}>{c.share.toFixed(1)}٪ از فروش این دوره</div>
          </div>
        ))}
      </div>

      {lowStock.length > 0 && (
        <div className="banner banner-demo" style={{ marginBottom: 0 }}>
          <AlertTriangle size={18} style={{ flexShrink: 0 }} />
          <span>
            <b>{num(lowStock.length)} محصول</b> کمتر از ۲۰ عدد موجودی دارند و در این دوره فروش داشته‌اند؛
            برای جلوگیری از تمام‌شدن موجودی پرفروش‌ها، سفارش خرید را بررسی کنید.
          </span>
          <button className="btn btn-ghost btn-sm" style={{ marginInlineStart: 'auto' }} onClick={() => setOnlyLowStock((v) => !v)}>
            {onlyLowStock ? 'حذف فیلتر' : 'نمایش فقط کم‌موجودها'}
          </button>
        </div>
      )}

      <div className="card">
        <CardHeader
          title="عملکرد محصولات"
          sub="حاشیه سود بر اساس بهای تمام‌شده ثبت‌شده در ووکامرس محاسبه می‌شود"
          right={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <div className="search-box" style={{ width: 210, padding: '6px 11px' }}>
                <Search size={15} />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجوی محصول یا برند…" />
              </div>
              <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="revenue">مرتب‌سازی: بیشترین درآمد</option>
                <option value="qty">بیشترین تعداد فروش</option>
                <option value="marginRate">بیشترین حاشیه سود</option>
                <option value="stock">کمترین موجودی</option>
              </select>
              <button className="btn btn-ghost btn-sm" onClick={() => exportProductsCsv(cur, catalog)}>
                <Download size={15} /> خروجی CSV
              </button>
            </div>
          }
        />
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>محصول</th><th>قیمت (تومان)</th><th>فروش</th><th>درآمد</th><th>حاشیه سود</th><th>موجودی</th><th>امتیاز خریداران</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const Icon = CAT_ICON[r.product.category] ?? Package;
                return (
                  <tr key={r.product.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                        <div className="prod-thumb" style={{ background: CAT_BG[r.product.category] ?? '#f0f2f5', color: '#425466' }}>
                          <Icon size={19} />
                        </div>
                        <div>
                          <div className="prod-name">{r.product.name}</div>
                          <div className="prod-meta">{r.product.category} · {r.product.brand} · {r.product.sku}</div>
                        </div>
                      </div>
                    </td>
                    <td className="num">{num(r.product.price)}</td>
                    <td>
                      <div className="num">{num(r.qty)} <span className="muted">عدد</span></div>
                      <div className="muted">{num(r.orders)} سفارش</div>
                    </td>
                    <td className="num">{num(r.revenue)}</td>
                    <td style={{ minWidth: 150 }}>
                      <div className="num" style={{ color: r.marginRate >= 30 ? '#0a7d5c' : r.marginRate >= 18 ? '#0a2540' : '#c22730' }}>
                        {r.marginRate.toFixed(1)}٪
                      </div>
                      <div className="progress" style={{ marginTop: 4, height: 5 }}>
                        <i style={{ width: `${Math.min(100, Math.max(0, r.marginRate))}%`, background: r.marginRate >= 30 ? '#0aa08c' : r.marginRate >= 18 ? '#635bff' : '#d9556b' }} />
                      </div>
                      <div className="muted">{toman(r.profit)} سود</div>
                    </td>
                    <td>
                      {r.product.stock < 20 ? (
                        <span className="tag warn">{num(r.product.stock)} عدد — رو به اتمام</span>
                      ) : (
                        <span>{num(r.product.stock)} عدد</span>
                      )}
                    </td>
                    <td>
                      <span className="star"><Star size={15} fill="#e8a13a" strokeWidth={0} /></span>{' '}
                      <b>{r.product.rating.toFixed(1).replace('.', '٫')}</b>
                      <span className="muted"> ({num(r.product.reviews)} دیدگاه)</span>
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={7} className="empty-state">محصولی با این جستجو/فیلتر پیدا نشد</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="pager">
          <span>نمایش <b>{num(rows.length)}</b> محصول</span>
          <div className="spacer" />
          <span>ستون «حاشیه سود» از (قیمت فروش − بهای تمام‌شده) محاسبه می‌شود و هزینه ارسال/عملیات در آن نیست.</span>
        </div>
      </div>
    </div>
  );
}
