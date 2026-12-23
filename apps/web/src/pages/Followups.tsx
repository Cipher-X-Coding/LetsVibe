import { useSearchParams } from 'react-router';
import { DelayedList } from './Delayed';
import { Fragment, useCallback, useState } from 'react';
import { api, currencyName, ORDER_STATUSES, type Amount, type Followup, type Followups, type Workspace } from '../api';
import { download } from '../Export';
import { CartList } from './Carts';
import { ResultsView } from './Results';
import { number, StorePage, useLive } from '../Filters';
import { secret } from '../privacy';
import { Glide, Select, Status, Help } from '../ui';

const DAYS = [[7, '۷ روز اخیر'], [30, '۳۰ روز اخیر'], [90, '۹۰ روز اخیر']] as const;
const PAGE = 30;
const money = (m: Amount) => `${secret(number(m.amount, ['IRT', 'IRR'].includes(m.currency) ? 0 : 2))} ${currencyName(m.currency)}`;
const day = (iso: string) => new Date(iso).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });

function Person({ row, base, all, done }: { row: Followup; base: string; all: boolean; done: () => Promise<void> }) {
  const [note, setNote] = useState('');
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `${base}/${row.store}/followups`;
  const act = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await run();
      await done();
      setWriting(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li>
      <div className="top">
        <span>{row.name || 'بی‌نام'}{all && <span className="muted"> · {row.storeName}</span>}</span>
        {row.money && <b>{money(row.money)}</b>}
      </div>
      <div className="meta">
        <span className="muted">{ORDER_STATUSES[row.status] ?? row.status} · {day(row.last)}{row.gateway && ` · ${row.gateway}`}{row.attempts > 1 && ` · ${number(row.attempts)} بار تلاش`}</span>
      </div>
      <div className="meta"><span className="muted">{row.items.map((i, n) => <Fragment key={n}>{n > 0 && '، '}<bdi>{i.name}</bdi> × {number(i.quantity)}</Fragment>)}</span></div>
      {row.followed && (
        <div className="meta">
          <span className="muted">پیگیری {row.followed.by && `توسط ${row.followed.by} `}در {day(row.followed.at)}{row.followed.note && `: ${row.followed.note}`}</span>
        </div>
      )}
      {row.bought && <p className="notice">خرید کرد{row.bought.money && `: ${money(row.bought.money)}`} · {day(row.bought.at)}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="follow-actions">
        {row.mobile && <a className="button" href={`tel:${row.mobile.replace(/[^\d+۰-۹]/g, '')}`}><bdi dir="ltr">{row.mobile}</bdi></a>}
        {row.followed
          ? <button type="button" disabled={busy} onClick={() => act(() => api(`${path}/${encodeURIComponent(row.person)}`, 'DELETE'))}>برداشتن علامت</button>
          : !writing && <button type="button" onClick={() => setWriting(true)}>پیگیری شد</button>}
      </div>
      {writing && !row.followed && (
        <form className="follow-actions" onSubmit={(e) => { e.preventDefault(); void act(() => api(path, 'POST', { person: row.person, note })); }}>
          <input aria-label="یادداشت" placeholder="یادداشت (اختیاری)، مثلاً «فردا زنگ بزنم»" maxLength={300} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="primary" disabled={busy}>ثبت</button>
          <button type="button" onClick={() => setWriting(false)}>انصراف</button>
        </form>
      )}
    </li>
  );
}

function View({ workspace, path, all }: { workspace: Workspace; path: string; all: boolean }) {
  const [days, setDays] = useState<number>(30);
  const [tab, setTab] = useState<'waiting' | 'followed'>('waiting');
  const [limit, setLimit] = useState(PAGE);
  const [failed, setFailed] = useState('');
  const load = useCallback(() => api<Followups>(`${path}/followups?days=${days}`), [path, days]);
  const { data, error, reload } = useLive(load);
  const base = `workspaces/${workspace.id}/stores`;
  const sums = (values?: Amount[]) => values?.map(money).join(' + ');
  const tile = (title: string, count: number, amount?: string) => (
    <div className="kpi"><span className="muted">{title}</span><b>{number(count)}</b><span className="versus muted">{amount}</span></div>
  );
  return (
    <>
      <div className="toolbar">
        <Select label="بازه" icon="calendar" value={days} options={DAYS} onChange={(v) => { setDays(v); setLimit(PAGE); }} />
        {workspace.role === 'owner' && (
          <button type="button" onClick={async () => {
            setFailed('');
            try { await download(`/api/${path}/followups/export?days=${days}`); } catch (e) { setFailed((e as Error).message); }
          }}>خروجی اکسل</button>
        )}
        <Help>
          <p>کسانی که سفارشی ناموفق، لغوشده یا پرداخت‌نشده دارند و بعد از آن خرید نکرده‌اند. خریدِ تا ۱۴ روز بعد از پیگیری، «خرید بعد از پیگیری» حساب می‌شود.</p>
          {!!data && data.noContact > 0 && <p>{number(data.noContact)} سفارش شماره ندارد و در فهرست نیست.</p>}
        </Help>
      </div>
      {failed && <p className="error" role="alert">{failed}</p>}
      <Status error={error} loading={!data} />
      {data && (
        <>
          <div className="card trend">
            <div className="metrics">
              {tile('منتظر پیگیری', data.totals.waiting, sums(data.totals.waitingMoney))}
              {tile('پیگیری‌شده', data.totals.followed)}
              {tile('خرید بعد از پیگیری', data.totals.bought, sums(data.totals.boughtMoney))}
            </div>
          </div>
          <Glide className="pills" role="group" aria-label="فهرست">
            {([['waiting', 'منتظر پیگیری'], ['followed', 'پیگیری‌شده']] as const).map(([key, label]) => (
              <button type="button" key={key} aria-pressed={tab === key} onClick={() => { setTab(key); setLimit(PAGE); }}>{label}</button>
            ))}
          </Glide>
          <div className="card">
            {data[tab].length === 0 ? <p className="muted">{tab === 'waiting' ? 'کسی منتظر پیگیری نیست.' : 'در این بازه کسی پیگیری نشده است.'}</p> : (
              <ul className="rows">
                {data[tab].slice(0, limit).map((row) => <Person key={`${row.store}:${row.person}`} row={row} base={base} all={all} done={reload} />)}
              </ul>
            )}
            {data[tab].length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
          </div>
        </>
      )}
    </>
  );
}

function Sections(props: { workspace: Workspace; path: string; all: boolean }) {
  // The dashboard's warning about late orders opens its list directly.
  const [params, setParams] = useSearchParams();
  const list = params.get('list');
  return (
    <>
      <Glide className="pills" role="group" aria-label="نوع سفارش">
        <button type="button" aria-pressed={list !== 'late' && list !== 'carts' && list !== 'results'} onClick={() => setParams({}, { replace: true })}>خرید ناتمام</button>
        <button type="button" aria-pressed={list === 'carts'} onClick={() => setParams({ list: 'carts' }, { replace: true })}>سبد رهاشده</button>
        <button type="button" aria-pressed={list === 'late'} onClick={() => setParams({ list: 'late' }, { replace: true })}>معطل ارسال</button>
        <button type="button" aria-pressed={list === 'results'} onClick={() => setParams({ list: 'results' }, { replace: true })}>نتیجه</button>
      </Glide>
      {list === 'results' ? <ResultsView path={props.path} all={props.all} />
        : list === 'late' ? <DelayedList path={props.path} all={props.all} />
        : list === 'carts' ? <CartList path={props.path} base={`workspaces/${props.workspace.id}/stores`} all={props.all} />
          : <View {...props} />}
    </>
  );
}

export function FollowupsPage({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="پیگیری سفارش‌ها">{(path, all) => <Sections workspace={workspace} path={path} all={all} />}</StorePage>;
}
