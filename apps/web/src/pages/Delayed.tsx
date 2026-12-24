import { useCallback, useState } from 'react';
import { api, currencyName, type Delayed } from '../api';
import { secret } from '../privacy';
import { number, useLive } from '../Filters';
import { Select, Status, Help } from '../ui';

const DAYS = [[2, 'دست‌کم ۲ روز پیش'], [3, 'دست‌کم ۳ روز پیش'], [5, 'دست‌کم ۵ روز پیش'], [7, 'دست‌کم یک هفته پیش']] as const;
const PAGE = 30;
const date = (iso: string) => new Date(iso).toLocaleDateString('fa-IR', { month: 'long', day: 'numeric' });

/** Paid orders that are still not marked completed, the oldest first. */
export function DelayedList({ path, all }: { path: string; all: boolean }) {
  // Unsaid until chosen, so the server answers with the owner's own number of days; a warning's link says its own.
  const [days, setDays] = useState(() => Number(new URLSearchParams(location.search).get('days')) || 0);
  const [limit, setLimit] = useState(PAGE);
  const load = useCallback(() => api<Delayed>(`${path}/followups/delayed${days ? `?days=${days}` : ''}`), [path, days]);
  const { data, error } = useLive(load);
  return (
    <>
      <div className="toolbar">
        <Select label="پرداخت‌شده" icon="calendar" prefix="پرداخت‌شده " value={days || (data?.days ?? 3)} options={DAYS} onChange={(v) => { setDays(v); setLimit(PAGE); }} />
        <Help><p>سفارش‌هایی که پولشان گرفته شده و هنوز «تکمیل‌شده» نیستند. قدیمی‌ترها بالاترند.</p></Help>
      </div>
      <Status error={error} loading={!data} />
      {data && (
        <>
          {data.unused.length > 0 && (
            <p className="notice">در {number(data.within)} روز اخیر هیچ سفارشی {all && `از «${data.unused.join('»، «')}» `}«تکمیل‌شده» نشده است. اگر بعد از ارسال وضعیت را عوض نمی‌کنید، این فهرست درست نیست.</p>
          )}
          <div className="card">
            {data.rows.length === 0 ? <p className="muted">سفارش معطلی نیست.</p> : (
              <>
                <b>{number(data.rows.length)} سفارش</b>
                <ul className="rows">
                  {data.rows.slice(0, limit).map((o) => (
                    <li key={o.key}>
                      <div className="top">
                        <span><bdi>{o.name || 'بدون نام'}</bdi>{all && <span className="muted"> · {o.storeName}</span>}</span>
                        <b>{number(o.days)} روز</b>
                      </div>
                      <div className="meta">
                        <span className="muted">سفارش <bdi>{o.number}</bdi> · {date(o.at)}{o.city && ` · ${o.city}`}{o.shipping && ` · ${o.shipping}`}</span>
                        {o.money && <span className="muted nowrap">{secret(number(o.money.amount, 0))} {currencyName(o.money.currency)}</span>}
                      </div>
                      <div className="meta"><span className="muted">{o.items.map((i) => `${i.name} × ${number(i.quantity)}`).join('، ')}</span></div>
                      {o.mobile && <div className="follow-actions"><a className="button" dir="ltr" href={`tel:${o.mobile}`}>{o.mobile}</a></div>}
                    </li>
                  ))}
                </ul>
                {data.rows.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
              </>
            )}
          </div>
          {data.older > 0 && <p className="muted">{number(data.older)} سفارشِ قدیمی‌تر از {number(data.within)} روز هم تکمیل‌نشده مانده و در فهرست نیست.</p>}
        </>
      )}
    </>
  );
}
