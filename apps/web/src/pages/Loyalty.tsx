import { useCallback, useState } from 'react';
import { api, currencyName, type FirstProducts, type Slipping, type Troubled, type Workspace } from '../api';
import { jalaliText } from '../DatePicker';
import { download } from '../Export';
import { amountIn, number, useLive } from '../Filters';
import { same } from '../Search';
import { MarkButton } from './Mark';
import { Status, Help } from '../ui';

const PAGE = 30;
const bar = (share: number) => ({ '--share': `${Math.max(0, Math.min(100, share))}%` }) as React.CSSProperties;
interface Props { workspace: Workspace; path: string; query: string }

const LATE = {
  slipping: {
    title: 'مشتریان همیشگی که مدتی است نیامده‌اند',
    help: 'مشتریانی که دست‌کم دو بار خریده‌اند و حالا بیش از دو برابرِ فاصلهٔ معمولشان (و دست‌کم ۴۵ روز) است که نیامده‌اند، تا یک سال. پرخریدترها بالاترند.',
  },
  due: {
    title: 'مشتریانی که وقت خرید بعدی‌شان رسیده',
    help: 'مشتریانی که دست‌کم دو بار خریده‌اند و از فاصلهٔ معمولشان یک هفته مانده یا گذشته است، ولی هنوز آن‌قدر دیر نکرده‌اند که «رو به رفتن» باشند. این تخمین است، مخصوصاً برای کسی که فقط دو بار خریده. پرخریدترها بالاترند.',
  },
};

/** When the usual time to buy again is, seen from today. */
const whenDue = (every: number, ago: number) => (ago === every ? 'موعدش امروز است'
  : ago < every ? `${number(every - ago)} روز تا موعد` : `${number(ago - every)} روز از موعد گذشته`);

/** Regular customers who are late or due, with what is needed to call them. */
export function SlippingList({ workspace, path, query, kind = 'slipping' }: Props & { kind?: keyof typeof LATE }) {
  const load = useCallback(() => api<Slipping>(`${path}/customers/slipping?${query}&kind=${kind}`), [path, query, kind]);
  const { data, error, reload } = useLive(load);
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
      <div className="lead"><p className="muted">{LATE[kind].title}</p><Help><p>{LATE[kind].help}</p></Help></div>
      {data.withoutDetails > 0 && (
        <p className="muted">{number(data.withoutDetails)} مشتری دیگر هم این وضع را دارند، ولی نام و شماره‌شان به روند نرسیده است (ارسال مشخصات مشتری در تنظیمات افزونه).</p>
      )}
      <div className="card">
        {data.people.length === 0 ? <p className="muted">فعلاً مشتری‌ای در این وضع نیست.</p> : (
          <>
            <div className="row">
              <b>{number(data.people.length)} نفر</b>
              {workspace.role === 'owner' && (
                <button type="button" onClick={() => { setFailed(''); download(`${path}/customers/slipping/export?${query}&kind=${kind}`).catch((e: Error) => setFailed(e.message)); }}>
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
                  <div className="meta"><span className="muted">{number(p.purchases)} بار خرید، معمولاً هر {number(p.every)} روز · <span className="nowrap">{kind === 'due' ? whenDue(p.every, p.ago) : `${number(p.ago)} روز است نیامده`}</span></span></div>
                  <div className="meta"><span className="muted">آخرین خرید {jalaliText(p.last)}{p.items.length > 0 && <>: <bdi>{p.items.join('، ')}</bdi></>}</span></div>
                  {p.followed && <div className="meta"><span className="muted">پیگیری {p.followed.by && `توسط ${p.followed.by} `}شد · {jalaliText(p.followed.at.slice(0, 10))}</span></div>}
                  {p.mobile && (
                    <div className="follow-actions">
                      <a className="button" dir="ltr" href={`tel:${p.mobile}`}>{p.mobile}</a>
                      {p.person && <MarkButton base={`workspaces/${workspace.id}/stores`} store={p.store} person={p.person} marked={!!p.followed} source={kind} done={reload} />}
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

/** Customers who often send goods back or cancel. */
export function TroubledList({ path, query }: Omit<Props, 'workspace'>) {
  const load = useCallback(() => api<Troubled>(`${path}/customers/troubled?${query}`), [path, query]);
  const { data, error } = useLive(load);
  const [limit, setLimit] = useState(PAGE);
  if (!data) return <Status error={error} loading />;
  const amount = amountIn(data.currency);
  return (
    <>
      <Status error={error} loading={false} />
      <div className="lead"><p className="muted">کسانی که زیاد مرجوع یا لغو می‌کنند</p><Help><p>در یک سال اخیر دست‌کم دو سفارش مرجوعی یا لغوشده دارند، و این‌ها دست‌کم یک‌سومِ سفارش‌هایشان است. لغوی که تا یک روز بعد یا قبلش خرید موفق دارد و پرداخت ناموفق حساب نمی‌شود. بعضی لغوها خودکار و به‌خاطر پرداخت‌نشدن است؛ پیش از تصمیم، سفارش‌ها را نگاه کنید.</p></Help></div>
      {data.withoutDetails > 0 && <p className="muted">{number(data.withoutDetails)} نفر دیگر هم این وضع را دارند، ولی نام و شماره‌شان به روند نرسیده است.</p>}
      <div className="card">
        {data.people.length === 0 ? <p className="muted">کسی با این وضع نیست.</p> : (
          <>
            <b>{number(data.people.length)} نفر</b>
            <ul className="rows">
              {data.people.slice(0, limit).map((p) => (
                <li key={p.key}>
                  <div className="top">
                    <span><bdi>{p.name || 'بدون نام'}</bdi></span>
                    <b>{[p.returned > 0 && `${number(p.returned)} مرجوعی`, p.cancelled > 0 && `${number(p.cancelled)} لغو`].filter(Boolean).join('، ')}</b>
                  </div>
                  <div className="meta">
                    <span className="muted">{number(p.kept)} خرید بدون مشکل · آخرین مورد {jalaliText(p.last)}</span>
                    {!!p.refunded && <span className="muted nowrap">برگشتی {amount(p.refunded)} {currencyName(data.shownCurrency)}</span>}
                  </div>
                  {p.mobile && <div className="follow-actions"><a className="button" dir="ltr" href={`tel:${p.mobile}`}>{p.mobile}</a></div>}
                </li>
              ))}
            </ul>
            {data.people.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>نمایش بیشتر ({number(data.people.length - limit)} نفر دیگر)</button>}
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
