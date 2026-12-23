import { useCallback, useState } from 'react';
import { api, type Restock } from '../api';
import { download } from '../Export';
import { number, useLive } from '../Filters';
import { same } from '../Search';
import { useImages } from '../Thumb';
import { Select, Status, Help } from '../ui';

const PAGE = 50;
const LEADS = [3, 7, 14, 30, 45, 60].map((d) => [d, `رسیدن کالا: ${number(d)} روز`] as const);
const COVERS = [14, 30, 60, 90].map((d) => [d, `خرید برای ${number(d)} روز`] as const);

/** A choice kept on this device, as the shop's own is the same every time. */
function useKept(key: string, fallback: number) {
  const [value, set] = useState(() => {
    try { return Number(localStorage.getItem(key)) || fallback; } catch { return fallback; }
  });
  return [value, (v: number) => { set(v); try { localStorage.setItem(key, String(v)); } catch { /* private window */ } }] as const;
}

/** What to order, how many, and by when. */
export function RestockList({ path, all }: { path: string; all: boolean }) {
  const image = useImages(path);
  const [lead, setLead] = useKept('restock-lead', 7);
  const [cover, setCover] = useKept('restock-cover', 30);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [failed, setFailed] = useState('');
  const load = useCallback(() => api<Restock>(`${path}/restock?lead=${lead}&cover=${cover}`), [path, lead, cover]);
  const { data, error } = useLive(load);
  const words = same(search).trim().split(/\s+/);
  const listed = data?.rows.filter((r) => words.every((w) => same(`${r.product} ${r.variation}`).includes(w))) ?? [];
  const urgent = data?.rows.filter((r) => r.orderIn <= 0).length ?? 0;
  return (
    <>
      <div className="toolbar">
        <Select label="از سفارش تا رسیدن کالا" icon="calendar" value={lead} options={LEADS} onChange={(v) => { setLead(v); setLimit(PAGE); }} />
        <Select label="مقدار خرید" value={cover} options={COVERS} onChange={(v) => { setCover(v); setLimit(PAGE); }} />
        <Help>
          <p>تعداد پیشنهادی = فروش روزانه × (روزهای رسیدن کالا + روزهایی که برایش می‌خرید) منهای موجودی. فروش روزانه از ۳۰ روزِ آخری است که کالا موجود بوده.</p>
          <p>سفارشی که داده‌اید و هنوز نرسیده، حساب نمی‌شود. کالای با کمتر از ۲ فروش و کالایی که بیش از ۹۰ روز است تمام شده و فروش نداشته، پیشنهاد نمی‌شود. مناسبت‌ها و حراج در نظر گرفته نمی‌شوند.</p>
        </Help>
      </div>
      <Status error={error} loading={!data} />
      {failed && <p className="error" role="alert">{failed}</p>}
      {data && (
        <div className="card">
          {data.rows.length === 0 ? <p className="muted">فعلاً چیزی لازم نیست بخرید.</p> : (
            <>
              <div className="row">
                <b>{number(data.rows.length)} کالا{urgent > 0 && ` · ${number(urgent)} فوری`}</b>
                <button type="button" onClick={() => { setFailed(''); download(`/api/${path}/restock/export?lead=${lead}&cover=${cover}`).catch((e: Error) => setFailed(e.message)); }}>خروجی اکسل</button>
              </div>
              <input type="search" aria-label="جست‌وجوی کالا" placeholder="نام محصول، رنگ یا سایز…" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
              {listed.length === 0 && <p className="muted">چیزی با این نام در این فهرست نیست.</p>}
              <ul className="rows">
                {listed.slice(0, limit).map((r) => (
                  <li key={r.key}>
                    <div className="top">
                      <span>{image(r.key)}<bdi>{r.product}</bdi>{r.variation && <> — <bdi>{r.variation}</bdi></>}{all && <span className="muted"> · {r.storeName}</span>}</span>
                      <b className="nowrap">{number(r.suggested)} عدد</b>
                    </div>
                    <div className="meta">
                      <span className="muted">{r.daysLeft === 0 && r.quantity <= 0 ? 'تمام شده' : `موجودی ${number(r.quantity)}`} · {number(r.sold)} فروش در {number(r.days)} روز (روزی {number(r.perDay, 2)})</span>
                    </div>
                    <div className="meta">
                      <span className={r.orderIn <= 0 ? 'error' : 'muted'}>
                        {r.orderIn > 0 ? `تا ${number(r.orderIn)} روز دیگر سفارش دهید` : 'همین حالا سفارش دهید'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
              {listed.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
            </>
          )}
        </div>
      )}
    </>
  );
}
