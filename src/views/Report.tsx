import { Printer, FileDown, FileText, Package, CheckCircle2 } from 'lucide-react';
import type { Order, Product } from '../lib/types';
import { summarize, byCategory, groupBy, productRows, type Insight } from '../lib/analytics';
import { num, toman, compactToman } from '../lib/format';
import { faDate } from '../lib/jalali';
import { exportOrdersCsv, exportProductsCsv, exportSummaryTxt } from '../lib/export';
import { StatusPill } from '../components/ui';

interface Props {
  cur: Order[];
  from: number;
  to: number;
  catalog: Product[];
  insights: Insight[];
  source: 'demo' | 'woocommerce' | 'csv';
  storeName: string;
}

export default function ReportView({ cur, from, to, catalog, insights, source, storeName }: Props) {
  const s = summarize(cur);
  const cats = byCategory(cur);
  const channels = groupBy(cur, (o) => o.channel);
  const top = productRows(cur, catalog).slice(0, 8);

  const kvs = [
    { k: 'چقدر فروختیم؟', v: toman(s.revenue) },
    { k: 'چند نفر خریدند؟', v: `${num(s.orders)} سفارش` },
    { k: 'هر خرید چقدر شد؟', v: toman(s.aov) },
    { k: 'سودمان چقدر شد؟', v: toman(s.profit) },
    { k: 'تخفیف دادیم', v: toman(s.discount) },
    { k: 'برگشتی‌ها', v: `${num(s.refundedCount)} سفارش · ${compactToman(s.refundedAmount)} تومان` },
    { k: 'چند نفر، در کل', v: num(s.uniqueCustomers) },
    { k: 'چند نفر دوباره برگشتند؟', v: `${s.repeatRate.toFixed(1).replace('.', '٫')}٪` },
    { k: 'چند کالا فروختیم', v: `${num(s.itemsSold)} عدد` },
  ];

  return (
    <div>
      <div className="filter-bar no-print">
        <span className="filter-note">این برگه را چاپ کن یا به‌صورت PDF ذخیره کن و برای شریک یا مدیرت بفرست.</span>
        <div style={{ flex: 1 }} />
        <button className="btn btn-ghost" onClick={() => exportOrdersCsv(cur)}><FileDown size={16} /> سفارش‌ها</button>
        <button className="btn btn-ghost" onClick={() => exportProductsCsv(cur, catalog)}><Package size={16} /> کالاها</button>
        <button className="btn btn-ghost" onClick={() => exportSummaryTxt(s, from, to)}><FileText size={16} /> خلاصه کوتاه</button>
        <button className="btn btn-primary" onClick={() => window.print()}><Printer size={16} /> چاپ کن</button>
      </div>

      <div className="card report-sheet">
        <div className="report-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="brand-mark">ل‌و</div>
            <div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>خلاصه بازارِ {storeName}</div>
              <div style={{ fontSize: 12, color: '#6f7f73' }}>
                بازه {faDate(from)} تا {faDate(to)} · چاپ‌شده در {faDate(Date.now(), { weekday: true })}
                {source === 'demo' && ' · حالت نمایشی (دیتای نمونه)'}
              </div>
            </div>
          </div>
          <span className="tag" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <CheckCircle2 size={13} style={{ color: '#2e7d4f' }} /> از دفتر «دخل‌وخرج»
          </span>
        </div>

        <div className="kv-grid">
          {kvs.map((x) => (
            <div key={x.k}><div className="k">{x.k}</div><div className="v">{x.v}</div></div>
          ))}
        </div>

        <div className="ledger-lines" style={{ padding: '20px 24px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
          <div>
            <h4 style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>کدام گروه کالا بیشتر فروخت؟</h4>
            {cats.map((c) => (
              <div key={c.name} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px dashed #efe8d3', fontSize: 13 }}>
                <span>{c.name}</span>
                <b>{compactToman(c.value)} <span style={{ color: '#8b9a8f', fontWeight: 500 }}>({c.share.toFixed(0)}٪)</span></b>
              </div>
            ))}
            <h4 style={{ fontSize: 14, fontWeight: 800, margin: '18px 0 10px' }}>مشتری‌ها از کجا آمدند؟</h4>
            {channels.map((c) => (
              <div key={c.name} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px dashed #efe8d3', fontSize: 13 }}>
                <span>{c.name}</span>
                <b>{num(c.count ?? 0)} سفارش</b>
              </div>
            ))}
          </div>
          <div>
            <h4 style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>نکته‌های مهم این مدت</h4>
            {insights.map((ins, i) => (
              <div key={i} style={{ padding: '9px 0', borderBottom: '1px dashed #efe8d3', fontSize: 13 }}>
                <b>{ins.title}</b>
                <div style={{ color: '#4c5d54', lineHeight: 1.8, marginTop: 2 }}>{ins.body}</div>
              </div>
            ))}
            {insights.length === 0 && <p style={{ color: '#6f7f73', fontSize: 13 }}>بینش کافی تولید نشد.</p>}
          </div>
        </div>

        <div style={{ padding: '0 24px 24px' }}>
          <h4 style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>پرفروش‌ترین کالاها</h4>
          <div className="table-wrap" style={{ border: '1px solid #e6dbc2', borderRadius: 10 }}>
            <table className="tbl" style={{ minWidth: 560 }}>
              <thead><tr><th>کالا</th><th>دسته</th><th>تعداد</th><th>درآمد</th><th>سود کالا</th></tr></thead>
              <tbody>
                {top.map((r) => (
                  <tr key={r.product.id}>
                    <td className="num" style={{ fontWeight: 600 }}>{r.product.name}</td>
                    <td>{r.product.category}</td>
                    <td>{num(r.qty)}</td>
                    <td className="num">{toman(r.revenue)}</td>
                    <td>{r.marginRate.toFixed(1).replace('.', '٫')}٪</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ fontSize: 11.5, color: '#8b9a8f', marginTop: 14, lineHeight: 1.8 }}>
            «فروختیم» یعنی سفارش‌های تمام‌شده و در حال آماده‌شدن؛ لغوشده و مرجوعی حساب نشده‌اند.
            سود هر کالا از قیمت فروش منهای خرج خریدنش حساب شده است.
          </p>
        </div>
      </div>

      <div className="no-print" style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 14, fontSize: 12, color: '#6f7f73', alignItems: 'center' }}>
        <StatusPill status="completed" /> این خلاصه مستقیم از سفارش‌های همین مدت ساخته شده است.
      </div>
    </div>
  );
}
