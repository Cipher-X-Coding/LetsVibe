import { useCallback, useState } from 'react';
import { api, type Deliveries, type Delivery, type Workspace } from '../api';
import { DatePicker } from '../DatePicker';
import { number, useLive } from '../Filters';
import { same } from '../Search';
import { useImages } from '../Thumb';
import { Glide, Select, Status, Help } from '../ui';

const PAGE = 30;
const SORTS = [['new', 'تازه‌ترین'], ['fast', 'تندفروش‌ترین'], ['slow', 'کندفروش‌ترین']] as const;
const SPEEDS = { fast: 'تند', usual: 'معمولی', slow: 'کند' } as const;
const day = (iso: string) => {
  const calendarDay = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return new Date(calendarDay ? `${iso}T00:00:00Z` : iso)
    .toLocaleDateString('fa-IR', { timeZone: calendarDay ? 'UTC' : undefined, month: 'long', day: 'numeric' });
};
const after = (days: number) => (days === 0 ? 'همان روز' : `${number(days)} روز`);
const bar = (share: number) => ({ '--share': `${share}%` }) as React.CSSProperties;
/** Persian and Arabic digits are read too, as that is what a phone's Persian keyboard types. */
const figure = (text: string) => Number(text.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace('٫', '.') || NaN);

/** Writing down a delivery, or correcting one that was noticed. */
function Edit({ row, path, done, close }: { row: Delivery; path: string; done: () => Promise<void>; close: () => void }) {
  const [date, setDate] = useState(row.date);
  const [received, setReceived] = useState(row.received === null ? '' : String(row.received));
  const [before, setBefore] = useState(row.before === null ? '' : String(row.before));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const base = `${path.replace(/\/stores\/[^/]+$/, '')}/stores/${row.store}/arrivals`;
  const act = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await run();
      await done();
      close();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      if (!date) { setError('تاریخ ورود را انتخاب کنید'); return; }
      void act(() => api(base, 'POST', {
        ...(row.id ? { id: row.id } : { productId: row.productId, variationId: row.variationId }),
        date, received: figure(received), before: figure(before || '0'),
      }));
    }}>
      <div className="follow-actions">
        <DatePicker label="تاریخ ورود" value={date} onChange={setDate} />
        <label className="counted">تعداد ورودی<input inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)} /></label>
        <label className="counted">مانده از قبل<input inputMode="decimal" placeholder="۰" value={before} onChange={(e) => setBefore(e.target.value)} /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="follow-actions">
        <button className="primary" disabled={busy}>ثبت</button>
        <button type="button" onClick={close}>انصراف</button>
        {row.id && <button type="button" disabled={busy} onClick={() => { if (window.confirm('این محموله حذف شود؟')) void act(() => api(`${base}/${row.id}`, 'DELETE')); }}>حذف محموله</button>}
      </div>
    </form>
  );
}

/** How fast each delivery is selling. */
export function ArrivalList({ workspace, path, all }: { workspace: Workspace; path: string; all: boolean }) {
  const image = useImages(path);
  const load = useCallback(() => api<Deliveries>(`${path}/arrivals`), [path]);
  const { data, error, reload } = useLive(load);
  const [estimates, setEstimates] = useState(false);
  const [sort, setSort] = useState<(typeof SORTS)[number][0]>('new');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState('');
  if (!data) return <Status error={error} loading />;
  const words = same(search).trim().split(/\s+/);
  const kind = data.rows.filter((r) => r.estimated === estimates);
  const listed = kind.filter((r) => words.every((w) => same(`${r.product} ${r.variation}`).includes(w)));
  // Speed goes by the pace; a delivery only days old has none to go by yet.
  if (sort !== 'new') listed.sort((a, b) => (sort === 'fast' ? b.perDay - a.perDay : a.perDay - b.perDay));
  const count = (estimated: boolean) => number(data.rows.filter((r) => r.estimated === estimated).length);
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setLimit(PAGE); setEditing(''); };
  return (
    <>
      <Status error={error} loading={false} />
      <div className="toolbar">
        <Select label="ترتیب" value={sort} options={SORTS} onChange={change(setSort)} />
        <Help>
          <p>هر بار که موجودی کالایی در سایت زیاد شود، یک محموله ثبت می‌شود. برگشتی و لغو سفارش حساب نمی‌شود. درصد فروش‌رفته یعنی فروش از روز ورود، تقسیم بر موجودیِ بعد از ورود. «تند» و «کند» در مقایسه با محموله‌های دیگر در همان سن است.</p>
          <p>«کالاهای قبلی» از پیش از شروع تشخیص مانده‌اند و عددشان تخمینی است: فروش از اولین سفارش تا امروز.</p>
        </Help>
      </div>
      <Glide className="pills" role="group" aria-label="نوع محموله">
        <button type="button" aria-pressed={!estimates} onClick={() => change(setEstimates)(false)}>محموله‌ها {count(false)}</button>
        <button type="button" aria-pressed={estimates} onClick={() => change(setEstimates)(true)}>کالاهای قبلی {count(true)}</button>
      </Glide>
      <div className="card">
        <input type="search" aria-label="جست‌وجوی کالا" placeholder="نام محصول، رنگ یا سایز…" value={search} onChange={(e) => change(setSearch)(e.target.value)} />
        {listed.length === 0 ? (
          <p className="muted">{search.trim() ? 'چیزی با این نام در این فهرست نیست.' : estimates ? 'موردی نیست.'
            : data.since ? `هنوز محموله‌ای نرسیده است. تشخیص از ${day(data.since)} شروع شده و با زیاد شدن موجودی در سایت، کالا اینجا می‌آید.`
              : 'هنوز موجودی از سایت نرسیده است.'}</p>
        ) : (
          <ul className="rows">
            {listed.slice(0, limit).map((r) => {
              const key = r.id || r.key;
              return (
                <li key={key}>
                  <div className="top">
                    <span>{image(r.key)}<bdi>{r.product}</bdi>{r.variation && <> — <bdi>{r.variation}</bdi></>}{all && <span className="muted"> · {r.storeName}</span>}</span>
                    <b className="nowrap">{r.percent === null ? `روزی ${number(r.perDay, 2)}` : `${number(r.percent, 0)}٪`}</b>
                  </div>
                  {r.percent !== null && <div className="bar" style={bar(r.percent)} />}
                  <div className="meta"><span className="muted">
                    {r.estimated ? `اولین فروش ${day(r.date)} · ${number(r.sold)} فروش در ${number(r.days)} روز · تخمینی`
                      : `ورود ${day(r.date)}: ${number(r.received!)} عدد${r.before ? ` (+${number(r.before)} مانده)` : ''} · ${number(r.sold)} فروش در ${number(Math.max(1, r.days))} روز (روزی ${number(r.perDay, 2)})`}
                  </span></div>
                  {!r.estimated && (
                    <div className="meta"><span className="muted">
                      {r.daysToFirst === null ? 'هنوز فروشی نداشته' : `اولین فروش: ${after(r.daysToFirst)}`}
                      {r.daysToHalf !== null && ` · نصف: ${after(r.daysToHalf)}`}
                      {r.daysToMost !== null && ` · ۸۰٪: ${after(r.daysToMost)}`}
                    </span></div>
                  )}
                  <div className="meta"><span className="muted">
                    {[r.speed && `سرعت ${SPEEDS[r.speed]}`, r.soldOut ? 'تمام شد' : r.over ? 'محمولهٔ بعدی رسیده' : r.daysLeft !== null && r.daysLeft <= 365 ? `حدود ${number(r.daysLeft)} روز دیگر تمام می‌شود` : '', r.manual && 'دستی'].filter(Boolean).join(' · ')}
                  </span>
                  {workspace.role === 'owner' && editing !== key && <button type="button" className="link" onClick={() => setEditing(key)}>{r.estimated ? 'ثبت محموله' : 'اصلاح'}</button>}
                  </div>
                  {editing === key && <Edit row={r} path={path} done={reload} close={() => setEditing('')} />}
                </li>
              );
            })}
          </ul>
        )}
        {listed.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
      </div>
    </>
  );
}
