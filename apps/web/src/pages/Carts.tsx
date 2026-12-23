import { useCallback, useState } from 'react';
import { api, currencyName, type Carts } from '../api';
import { number, useLive } from '../Filters';
import { secret } from '../privacy';
import { Status, Help } from '../ui';

const PAGE = 30;
const when = (iso: string) => new Date(iso).toLocaleString('fa-IR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
type Row = Carts['rows'][number];

/** One cart, with a mark that someone has called about it. */
function Cart({ row, base, all, done }: { row: Row; base: string; all: boolean; done: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function mark() {
    setBusy(true);
    setError('');
    const path = `${base}/${row.store}/followups`;
    try {
      await (row.followed ? api(`${path}/${encodeURIComponent(row.person)}`, 'DELETE') : api(path, 'POST', { person: row.person, note: '' }));
      await done();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <li>
      <div className="top">
        <span><bdi>{row.name || 'بی‌نام'}</bdi>{all && <span className="muted"> · {row.storeName}</span>}</span>
        {row.money && <b>{secret(number(row.money.amount, 0))} {currencyName(row.money.currency)}</b>}
      </div>
      <div className="meta"><span className="muted">{row.items.map((i) => `${i.name} × ${number(i.quantity)}`).join('، ')}</span></div>
      <div className="meta"><span className="muted">{when(row.at)}{row.followed && ` · پیگیری ${row.followed.by ? `توسط ${row.followed.by} ` : ''}شد`}</span></div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="follow-actions">
        <a className="button" dir="ltr" href={`tel:${row.mobile}`}>{row.mobile}</a>
        <button type="button" disabled={busy} onClick={() => void mark()}>{row.followed ? 'برداشتن علامت' : 'پیگیری شد'}</button>
      </div>
    </li>
  );
}

/** Goods put in a cart by someone known by phone, who then placed no order. */
export function CartList({ path, base, all }: { path: string; base: string; all: boolean }) {
  const [limit, setLimit] = useState(PAGE);
  const load = useCallback(() => api<Carts>(`${path}/followups/carts`), [path]);
  const { data, error, reload } = useLive(load);
  if (!data) return <Status error={error} loading />;
  const named = (stores: string[]) => (all ? ` («${stores.join('»، «')}»)` : '');
  return (
    <>
      <Status error={error} loading={false} />
      <div className="lead">
        <p className="muted">سبدهای رهاشدهٔ {number(data.within)} روز اخیر</p>
        <Help><p>کسانی که کالا به سبد اضافه کرده‌اند، دست‌کم یک ساعت است کاری نکرده‌اند و سفارشی هم ثبت نکرده‌اند. فقط کسانی دیده می‌شوند که شماره‌شان معلوم است: وارد حساب شده‌اند یا آن را در صفحهٔ پرداخت نوشته‌اند. فهرست هر ۱۵ دقیقه از سایت می‌رسد.</p></Help>
      </div>
      {data.silent.length > 0 && <p className="notice">برای دیدن سبدها، افزونهٔ نسخهٔ ۰.۹.۰ یا تازه‌تر را روی سایت نصب کنید{named(data.silent)}. بعد از نصب تا ۱۵ دقیقه صبر کنید.</p>}
      {data.unnamed.length > 0 && <p className="notice">ارسال مشخصات مشتری در تنظیمات افزونه خاموش است{named(data.unnamed)}، پس سبدی با شماره نمی‌رسد.</p>}
      <div className="card">
        {data.rows.length === 0 ? <p className="muted">سبد رهاشده‌ای نیست.</p> : (
          <>
            <b>{number(data.rows.length)} نفر</b>
            <ul className="rows">
              {data.rows.slice(0, limit).map((row) => <Cart key={`${row.store}:${row.person}`} row={row} base={base} all={all} done={reload} />)}
            </ul>
            {data.rows.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
          </>
        )}
      </div>
      {data.anonymous > 0 && <p className="muted">{number(data.anonymous)} سبد دیگر هم هست که صاحبشان شماره‌ای نداده است.</p>}
    </>
  );
}
