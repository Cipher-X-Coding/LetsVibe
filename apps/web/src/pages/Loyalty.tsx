import { useCallback, useState } from 'react';
import { api, currencyName, type FirstProducts, type Slipping, type Workspace } from '../api';
import { jalaliText } from '../DatePicker';
import { download } from '../Export';
import { amountIn, number, useLive } from '../Filters';
import { same } from '../Search';
import { Status, Help } from '../ui';

const PAGE = 30;
const bar = (share: number) => ({ '--share': `${Math.max(0, Math.min(100, share))}%` }) as React.CSSProperties;
interface Props { workspace: Workspace; path: string; query: string }

/** Regular customers who are late, with what is needed to call them. */
export function SlippingList({ workspace, path, query }: Props) {
  const load = useCallback(() => api<Slipping>(`${path}/customers/slipping?${query}`), [path, query]);
  const { data, error } = useLive(load);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [failed, setFailed] = useState('');
  if (!data) return <Status error={error} loading />;
  const amount = amountIn(data.currency);
  const words = same(search).trim().split(/\s+/);
  const listed = search.trim()
    ? data.people.filter((p) => words.every((w) => same(`${p.name} ${p.mobile} ${p.items.join(' ')}`).includes(w)))
    : data.people;
  return (
    <>
      <Status error={error || failed} loading={false} />
      <div className="lead"><p className="muted">مشتریان همیشگی که مدتی است نیامده‌اند</p><Help><p>مشتریانی که دست‌کم دو بار خریده‌اند و حالا بیش از دو برابرِ فاصلهٔ معمولشان (و دست‌کم ۴۵ روز) است که نیامده‌اند، تا یک سال. پرخریدترها بالاترند.</p></Help></div>
      {data.withoutDetails > 0 && (
        <p className="muted">{number(data.withoutDetails)} مشتری دیگر هم این وضع را دارند، ولی نام و شماره‌شان به روند نرسیده است (ارسال مشخصات مشتری در تنظیمات افزونه).</p>
      )}
      <div className="card">
        {data.people.length === 0 ? <p className="muted">فعلاً مشتری‌ای در این وضع نیست.</p> : (
          <>
            <div className="row">
              <b>{number(data.people.length)} نفر</b>
              {workspace.role === 'owner' && (
                <button type="button" onClick={() => { setFailed(''); download(`${path}/customers/slipping/export?${query}`).catch((e: Error) => setFailed(e.message)); }}>
                  خروجی اکسل
                </button>
              )}
            </div>
            <input type="search" aria-label="جست‌وجوی مشتری" placeholder="نام، شماره یا کالا…" value={search}
              onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
            <ul className="rows">
              {listed.slice(0, limit).map((p) => (
                <li key={p.key}>
                  <div className="top">
                    <span><bdi>{p.name || 'بدون نام'}</bdi></span>
                    {p.sales !== undefined && <b>{amount(p.sales)} {currencyName(data.shownCurrency)}</b>}
                  </div>
                  <div className="meta"><span className="muted">{number(p.purchases)} بار خرید، معمولاً هر {number(p.every)} روز · <span className="nowrap">{number(p.ago)} روز است نیامده</span></span></div>
                  <div className="meta"><span className="muted">آخرین خرید {jalaliText(p.last)}{p.items.length > 0 && <>: <bdi>{p.items.join('، ')}</bdi></>}</span></div>
                  {p.mobile && (
                    <div className="follow-actions">
                      <a className="button" dir="ltr" href={`tel:${p.mobile}`}>{p.mobile}</a>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {listed.length === 0 && <p className="muted">کسی با این مشخصات پیدا نشد.</p>}
            {listed.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>نمایش بیشتر ({number(listed.length - limit)} نفر دیگر)</button>}
          </>
        )}
      </div>
    </>
  );
}

/** Which first purchase brings people back. */
export function FirstProductList({ workspace, path, query }: Props) {
  const load = useCallback(() => api<FirstProducts>(`${path}/customers/first-products?${query}`), [path, query]);
  const { data, error } = useLive(load);
  const [limit, setLimit] = useState(PAGE);
  if (!data) return <Status error={error} loading />;
  const amount = amountIn(data.currency);
  return (
    <>
      <Status error={error} loading={false} />
      <div className="lead">
      <p className="muted">
        کسانی که اولین خریدشان این محصول را داشته، چند درصدشان تا {number(data.days)} روز بعد دوباره خریده‌اند.
        {data.customers > 0 && <> میانگین همهٔ مشتریان: <b>{number(data.rate, 1)}٪</b>.</>}
      </p>
      <Help><p>فقط کسانی شمرده می‌شوند که اولین خریدشان دست‌کم {number(data.days)} روز پیش بوده. سبدی که چند محصول دارد برای هر کدام حساب می‌شود، و محصولی با کمتر از {number(data.fewest)} خریدار نمی‌آید.
        با تعداد کم، درصدها قطعی نیستند.</p></Help>
      </div>
      <div className="card">
        {data.products.length === 0 ? (
          <p className="muted">هنوز داده کافی نیست: برای هر محصول دست‌کم {number(data.fewest)} مشتری لازم است که اولین خریدشان بیش از {number(data.days)} روز پیش بوده باشد.</p>
        ) : (
          <>
            <ul className="rows">
              {data.products.slice(0, limit).map((p) => (
                <li key={p.key}>
                  <div className="top"><span><bdi>{p.name}</bdi></span><b>{number(p.rate, 1)}٪</b></div>
                  <div className="bar" style={bar(p.rate)} />
                  <div className="meta"><span className="muted">
                    {number(p.returned)} نفر از {number(p.customers)} نفر برگشتند
                    {p.medianDays !== null && ` · نیمی از آن‌ها تا ${number(p.medianDays)} روز`}
                    {!workspace.hideAmounts && p.salesPerCustomer !== undefined && ` · هر مشتری در مجموع ${amount(p.salesPerCustomer)} ${currencyName(data.shownCurrency)}`}
                  </span></div>
                </li>
              ))}
            </ul>
            {data.products.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>نمایش بیشتر ({number(data.products.length - limit)} محصول دیگر)</button>}
          </>
        )}
      </div>
    </>
  );
}
