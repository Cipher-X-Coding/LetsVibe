import { useCallback, useState } from 'react';
import { api, currencyName, type Amount, type Results, type Source } from '../api';
import { number, useLive } from '../Filters';
import { secret } from '../privacy';
import { Select, Status, Help } from '../ui';

const DAYS = [[7, '۷ روز اخیر'], [30, '۳۰ روز اخیر'], [90, '۹۰ روز اخیر']] as const;
const PAGE = 30;
const LISTS: Record<Source, string> = { order: 'خرید ناتمام', cart: 'سبد رهاشده', due: 'وقت خرید', slipping: 'رو به رفتن' };
const money = (m: Amount) => `${secret(number(m.amount, ['IRT', 'IRR'].includes(m.currency) ? 0 : 2))} ${currencyName(m.currency)}`;
const sums = (values?: Amount[]) => values?.map(money).join(' + ');
const day = (iso: string) => new Date(iso).toLocaleDateString('fa-IR', { month: 'long', day: 'numeric' });

/** One row per list or per colleague: how many were contacted, and what they bought. */
function Table({ title, rows }: { title: string; rows: (Results['users'][number] & { label: string })[] }) {
  return (
    <div className="card">
      <b>{title}</b>
      <ul className="rows">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="top"><span><bdi>{r.label}</bdi></span><b>{sums(r.money)}</b></div>
            <div className="meta"><span className="muted">{number(r.bought)} خرید از {number(r.people)} نفر</span></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What the calls and messages brought back. */
export function ResultsView({ path, all }: { path: string; all: boolean }) {
  const [days, setDays] = useState<number>(30);
  const [limit, setLimit] = useState(PAGE);
  const load = useCallback(() => api<Results>(`${path}/followups/results?days=${days}`), [path, days]);
  const { data, error } = useLive(load);
  const tile = (title: string, value: string, note?: string) => (
    <div className="kpi"><span className="muted">{title}</span><b>{value}</b><span className="versus muted">{note}</span></div>
  );
  return (
    <>
      <div className="toolbar">
        <Select label="بازهٔ تماس‌ها" icon="calendar" value={days} options={DAYS} onChange={(v) => { setDays(v); setLimit(PAGE); }} />
        <Help><p>کسانی که برایشان «پیگیری شد» زده‌اید و تا ۱۴ روز بعدش خرید کرده‌اند. هر خرید یک بار و برای آخرین تماسِ پیش از آن حساب می‌شود؛ سفارشِ مرجوع‌شده حساب نمی‌شود. بعضی از این‌ها بدون تماس هم خرید می‌کردند، پس همهٔ این مبلغ را حاصل تماس ندانید.</p></Help>
      </div>
      <Status error={error} loading={!data} />
      {data && (data.people === 0 ? (
        <div className="card"><p className="muted">در این بازه کسی پیگیری نشده است. بعد از هر تماس یا پیام، «پیگیری شد» را بزنید تا نتیجه‌اش اینجا بیاید.</p></div>
      ) : (
        <>
          <div className="card trend">
            <div className="metrics">
              {tile('تماس گرفته‌شده', `${number(data.people)} نفر`, data.open > 0 ? `${number(data.open)} نفر هنوز در مهلت` : undefined)}
              {tile('خرید کردند', `${number(data.bought)} نفر`, `${number((data.bought / data.people) * 100, 0)}٪`)}
              {data.money && tile('مبلغ خریدشان', sums(data.money) || '۰')}
            </div>
          </div>
          <Table title="از کدام فهرست" rows={data.sources.map((r) => ({ ...r, label: LISTS[r.key] }))} />
          {data.users.length > 1 && <Table title="چه کسی تماس گرفت" rows={data.users.map((r) => ({ ...r, label: r.key || 'کاربر حذف‌شده' }))} />}
          {data.wins.length > 0 && (
            <div className="card">
              <b>خریدها</b>
              <ul className="rows">
                {data.wins.slice(0, limit).map((w) => (
                  <li key={`${w.store}:${w.person}:${w.contacted}`}>
                    <div className="top">
                      <span><bdi>{w.name || 'بی‌نام'}</bdi>{all && <span className="muted"> · {w.storeName}</span>}</span>
                      {w.money && <b>{money(w.money)}</b>}
                    </div>
                    <div className="meta"><span className="muted">{LISTS[w.source]} · تماس {day(w.contacted)}{w.by && ` (${w.by})`} · خرید {day(w.bought)}</span></div>
                  </li>
                ))}
              </ul>
              {data.wins.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
            </div>
          )}
        </>
      ))}
    </>
  );
}
