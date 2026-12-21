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
    { k: 'فروش خالص', v: toman(s.revenue) },
    { k: 'تعداد سفارش نهایی', v: `${num(s.orders)} سفارش` },
    { k: 'میانگین مبلغ سفارش', v: toman(s.aov) },
    { k: 'سود ناخالص برآوردی', v: toman(s.profit) },
    { k: 'تخفیف اعطایی', v: toman(s.discount) },
    { k: 'مرجوعی', v: `${num(s.refundedCount)} سفارش · ${compactToman(s.refundedAmount)} تومان` },
    { k: 'مشتری یکتا', v: num(s.uniqueCustomers) },
    { k: 'نرخ خرید مجدد', v: `${s.repeatRate.toFixed(1).replace('.', '٫')}٪` },
    { k: 'اقلام فروخته‌شده', v: `${num(s.itemsSold)} عدد` },
  ];

  return (
    <div>
      <div className="filter-bar no-print">
        <span className="filter-note">این صفحه نسخه قابل چاپ گزارش است؛ برای PDF، «چاپ / PDF» را بزنید و ذخیره به‌صورت PDF را انتخاب کنید.</span>
        <div style={{ flex: 1 }} />
        <button className="btn btn-ghost" onClick={() => exportOrdersCsv(cur)}><FileDown size={16} /> سفارش‌ها</button>
        <button className="btn btn-ghost" onClick={() => exportProductsCsv(cur, catalog)}><Package size={16} /> کالاها (CSV)</button>
        <button className="btn btn-ghost" onClick={() => exportSummaryTxt(s, from, to)}><FileText size={16} /> خلاصه (TXT)</button>
        <button className="btn btn-primary" onClick={() => window.print()}><Printer size={16} /> چاپ / PDF</button>
      </div>

      <div className="card report-sheet">
        <div className="report-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="brand-mark">ل‌و</div>
            <div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>گزارش فروش {storeName}</div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                بازه {faDate(from)} تا {faDate(to)} · تهیه‌شده در {faDate(Date.now(), { weekday: true })}
                {source === 'demo' && ' · حالت نمایشی (دیتای نمونه)'}
              </div>
            </div>
          </div>
          <span className="tag" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <CheckCircle2 size={13} style={{ color: 'var(--green)' }} /> گزارش سیستمی لِتس‌وایب
          </span>
        </div>

        <div className="kv-grid">
          {kvs.map((x) => (
            <div key={x.k}><div className="k">{x.k}</div><div className="v">{x.v}</div></div>
          ))}
        </div>

        <div className="ledger-lines" style={{ padding: '20px 24px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
          <div>
            <h4 style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>فروش بر اساس دسته‌بندی</h4>
            {cats.map((c) => (
              <div key={c.name} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px dashed var(--border)', fontSize: 13 }}>
                <span>{c.name}</span>
                <b>{compactToman(c.value)} <span style={{ color: 'var(--ink-4)', fontWeight: 500 }}>({c.share.toFixed(0)}٪)</span></b>
              </div>
            ))}
            <h4 style={{ fontSize: 14, fontWeight: 800, margin: '18px 0 10px' }}>کانال‌های فروش</h4>
            {channels.map((c) => (
              <div key={c.name} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px dashed var(--border)', fontSize: 13 }}>
                <span>{c.name}</span>
                <b>{num(c.count ?? 0)} سفارش</b>
              </div>
            ))}
          </div>
          <div>
            <h4 style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>بینش‌های مهم این دوره</h4>
            {insights.map((ins, i) => (
              <div key={i} style={{ padding: '9px 0', borderBottom: '1px dashed var(--border)', fontSize: 13 }}>
                <b>{ins.title}</b>
                <div style={{ color: 'var(--ink-2)', lineHeight: 1.8, marginTop: 2 }}>{ins.body}</div>
              </div>
            ))}
            {insights.length === 0 && <p style={{ color: 'var(--ink-3)', fontSize: 13 }}>بینش کافی تولید نشد.</p>}
          </div>
        </div>

        <div style={{ padding: '0 24px 24px' }}>
          <h4 style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>پرفروش‌ترین کالاها</h4>
          <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 10 }}>
            <table className="tbl" style={{ minWidth: 560 }}>
              <thead><tr><th>محصول</th><th>دسته</th><th>تعداد</th><th>درآمد</th><th>حاشیه سود</th></tr></thead>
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
          <p style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 14, lineHeight: 1.8 }}>
            فروش خالص شامل سفارش‌های «تکمیل‌شده» و «در حال پردازش» است؛ سفارش‌های لغوشده و مرجوعی در فروش شمرده نمی‌شوند.
            حاشیه سود بر اساس بهای تمام‌شده ثبت‌شده برای هر کالا محاسبه شده است.
          </p>
        </div>
      </div>

      <div className="no-print" style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 14, fontSize: 12, color: 'var(--ink-3)', alignItems: 'center' }}>
        <StatusPill status="completed" /> این گزارش مستقیم از داده‌های سفارش دوره انتخاب‌شده ساخته شده است.
      </div>
    </div>
  );
}
