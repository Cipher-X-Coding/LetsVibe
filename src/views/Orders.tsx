import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import type { Order, OrderStatus } from '../lib/types';
import { STATUS_LABELS } from '../lib/types';
import { num, toman, toFa } from '../lib/format';
import { faDate } from '../lib/jalali';
import { StatusPill } from '../components/ui';
import { exportOrdersCsv } from '../lib/export';

const PAGE = 15;

const GATEWAYS = ['زرین‌پال', 'زیبال', 'آیدی‌پی', 'پی‌پینگ'];
function hashOf(s: string) { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
function gatewayOf(o: Order) {
  if (o.payment === 'پرداخت در محل') return 'پرداخت در محل (تحویل پیک)';
  if (o.payment === 'کیف پول') return 'کیف پول';
  return `${GATEWAYS[hashOf(o.id) % GATEWAYS.length]} — پرداخت موفق`;
}
function trackingOf(id: string) {
  return `IR${String(1000000000000 + (hashOf(id) % 8999999999999)).padStart(13, '0')}`;
}
const STATUSES: ('all' | OrderStatus)[] = ['all', 'completed', 'processing', 'on-hold', 'pending', 'cancelled', 'refunded'];

export default function OrdersView({ orders, globalQuery }: { orders: Order[]; globalQuery: string }) {
  const [status, setStatus] = useState<'all' | OrderStatus>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of orders) m.set(o.status, (m.get(o.status) ?? 0) + 1);
    return m;
  }, [orders]);

  const filtered = useMemo(() => {
    const needle = (q || globalQuery).trim();
    return orders
      .filter((o) => status === 'all' || o.status === status)
      .filter((o) =>
        !needle ||
        o.id.toLowerCase().includes(needle.toLowerCase()) ||
        o.customerName.includes(needle) ||
        o.city.includes(needle) ||
        o.items.some((it) => it.name.includes(needle)),
      )
      .sort((a, b) => b.ts - a.ts);
  }, [orders, status, q, globalQuery]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const pageRows = filtered.slice(page * PAGE, page * PAGE + PAGE);
  const effectiveQuery = globalQuery || q;

  return (
    <div className="card">
      <div className="card-hd" style={{ paddingBottom: 10 }}>
        <div>
          <h3>همه سفارش‌ها</h3>
          <div className="sub">همه سفارش‌های بازه انتخاب‌شده — برای دیدن جزئیات هر سفارش روی آن کلیک کنید</div>
        </div>
        <div className="spacer" />
        <div className="search-box" style={{ width: 220, padding: '6px 11px' }}>
          <Search size={15} />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder="جستجوی شماره سفارش، مشتری یا کالا…" />
        </div>
        <button className="btn btn-ghost btn-sm" disabled={filtered.length === 0} onClick={() => exportOrdersCsv(filtered)}>
          <Download size={15} /> خروجی CSV
        </button>
      </div>

      <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', padding: '0 20px 14px' }}>
        {STATUSES.map((st) => {
          const n = st === 'all' ? orders.length : counts.get(st) ?? 0;
          const label = st === 'all' ? 'همه وضعیت‌ها' : STATUS_LABELS[st];
          return (
            <button
              key={st}
              onClick={() => { setStatus(st); setPage(0); }}
              className="btn btn-sm"
              style={{
                border: `1px solid ${status === st ? 'var(--primary)' : 'var(--border-strong)'}`,
                background: status === st ? 'var(--primary-soft)' : '#fff',
                color: status === st ? 'var(--primary-hover)' : 'var(--ink-2)',
                fontWeight: status === st ? 800 : 600,
              }}
            >
              {label} <span style={{ opacity: 0.7 }}>({num(n)})</span>
            </button>
          );
        })}
      </div>

      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th style={{ width: 34 }}></th><th>شماره سفارش</th><th>تاریخ</th><th>مشتری</th><th>مقصد</th><th>کانال / پرداخت</th><th>مبلغ نهایی</th><th>وضعیت</th></tr>
          </thead>
          <tbody>
            {pageRows.map((o) => {
              const open = expanded === o.id;
              const d = new Date(o.ts);
              const time = `${toFa(String(d.getHours()).padStart(2, '0'))}:${toFa(String(d.getMinutes()).padStart(2, '0'))}`;
              return (
                <Fragment key={o.id}>
                  <tr onClick={() => setExpanded(open ? null : o.id)} style={{ cursor: 'pointer' }}>
                    <td><ChevronDown size={16} style={{ color: 'var(--ink-4)', transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .15s' }} /></td>
                    <td className="num" style={{ direction: 'ltr', textAlign: 'right' }}>{o.id}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{faDate(o.ts, { short: true })}</div>
                      <div className="muted">ساعت {time}</div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{o.customerName}</div>
                      <div className="muted">{o.customerType === 'new' ? 'مشتری جدید' : 'مشتری بازگشتی'}{o.coupon ? ` · کد ${o.coupon}` : ''}</div>
                    </td>
                    <td>{o.province}<div className="muted">{o.city}</div></td>
                    <td>
                      <div>{o.channel}</div>
                      <div className="muted">{o.payment}</div>
                    </td>
                    <td className="num">{num(o.total)} <span className="muted">تومان</span></td>
                    <td><StatusPill status={o.status} /></td>
                  </tr>
                  {open && (
                    <tr style={{ background: 'var(--card-soft)' }}>
                      <td colSpan={8} style={{ padding: '14px 44px' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 18 }}>
                          <div>
                            <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-3)', marginBottom: 8 }}>اقلام سفارش</div>
                            {o.items.map((it, idx) => (
                              <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed var(--border)', fontSize: 13 }}>
                                <span>{it.name} <span className="muted">× {num(it.qty)} · {it.category}</span></span>
                                <b>{num(it.unitPrice * it.qty)} تومان</b>
                              </div>
                            ))}
                          </div>
                          <div style={{ fontSize: 13, lineHeight: 2 }}>
                            <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-3)' }}>خلاصه مبالغ</div>
                            <div>جمع اقلام: <b>{toman(o.subtotal)}</b></div>
                            <div>تخفیف: <b style={{ color: 'var(--red)' }}>− {toman(o.discount)}</b></div>
                            <div>هزینه ارسال: <b>{o.shipping ? toman(o.shipping) : 'رایگان'}</b></div>
                            <div>مبلغ نهایی: <b>{toman(o.total)}</b></div>
                            <div>{o.payment === 'درگاه آنلاین' ? 'درگاه' : 'روش پرداخت'}: <b>{gatewayOf(o)}</b></div>
                            <div>کد رهگیری پست: <b dir="ltr" style={{ unicodeBidi: 'isolate', fontFamily: 'ui-monospace,monospace', fontSize: 12 }}>{trackingOf(o.id)}</b></div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {filtered.length === 0 && (
              <tr><td colSpan={8} className="empty-state">سفارشی با این فیلتر پیدا نشد{effectiveQuery ? ` برای «${effectiveQuery}»` : ''}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="pager">
        <span>نمایش <b>{num(pageRows.length)}</b> از <b>{num(filtered.length)}</b> سفارش</span>
        <div className="spacer" />
        <button className="btn btn-ghost btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
          <ChevronRight size={15} /> قبلی
        </button>
        <span>صفحه {num(page + 1)} از {num(pages)}</span>
        <button className="btn btn-ghost btn-sm" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>
          بعدی <ChevronLeft size={15} />
        </button>
      </div>
    </div>
  );
}
