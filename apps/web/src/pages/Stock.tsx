import { useCallback, useState } from 'react';
import { useImages } from '../Thumb';
import { api, type Stock, type StockRow, type Workspace } from '../api';
import { number, StorePage, useLive } from '../Filters';
import { same } from '../Search';
import { Glide, Select, Status, Help } from '../ui';
import { ClearanceList } from './Clearance';
import { useDeepLink } from '../DeepLink';
import { ArrivalList } from './Arrivals';
import { RestockList } from './Restock';

const WINDOWS = [[7, 'سرعت فروش ۷ روز اخیر'], [30, 'سرعت فروش ۳۰ روز اخیر'], [90, 'سرعت فروش ۹۰ روز اخیر']] as const;
const TABS = { soon: 'رو به اتمام', out: 'تمام‌شده', enough: 'کافی', idle: 'بدون فروش', uncounted: 'بدون تعداد' } as const;
const EMPTY: Record<StockRow['state'], string> = {
  soon: 'چیزی تا ۱۴ روز آینده تمام نمی‌شود.', out: 'چیزی تمام نشده است.', enough: 'موردی نیست.',
  idle: 'همهٔ کالاهای موجود در این بازه فروش داشته‌اند.', uncounted: 'تعداد موجودی همهٔ کالاها در سایت ثبت شده است.',
};
const PAGE = 50;

/** «حدود ۵ دی», the day it would be gone. */
const goneOn = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('fa-IR', { month: 'long', day: 'numeric' });

function View({ path, all }: { path: string; all: boolean }) {
  const image = useImages(path);
  const [window, setWindow] = useState<number>(30);
  const [tab, setTab] = useState<StockRow['state']>('soon');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const load = useCallback(() => api<Stock>(`${path}/stock?window=${window}`), [path, window]);
  const { data, error } = useLive(load);
  const words = same(search).trim().split(/\s+/);
  const listed = data?.rows.filter((r) => r.state === tab && words.every((w) => same(`${r.product} ${r.variation}`).includes(w))) ?? [];

  const figure = (r: StockRow) => {
    if (r.state === 'out') return 'تمام شده';
    if (r.state === 'uncounted') return 'موجود';
    if (r.daysLeft === null) return `${number(r.quantity!)} عدد`;
    if (r.daysLeft === 0) return 'کمتر از یک روز';
    return r.daysLeft > 365 ? 'بیش از یک سال' : `${number(r.daysLeft)} روز`;
  };
  return (
    <>
      <div className="toolbar">
        <Select label="سرعت فروش" icon="calendar" value={window} options={WINDOWS} onChange={(v) => { setWindow(v); setLimit(PAGE); }} />
      </div>
      <Status error={error} loading={!data} />
      {data && data.missing.length > 0 && (
        <p className="notice">موجودی {all ? `«${data.missing.join('»، «')}»` : 'این فروشگاه'} هنوز نرسیده است. افزونهٔ روند را در سایت نصب کنید و چند دقیقه صبر کنید.</p>
      )}
      {data && data.rows.length > 0 && (
        <>
          <div className="lead">
            <p className="muted period">{data.updatedAt && `آخرین دریافت موجودی: ${new Date(data.updatedAt).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' })}`}</p>
            <Help><p>موجودی تقسیم بر میانگین فروش روزانه؛ «رو به اتمام» یعنی تا ۱۴ روز دیگر.</p></Help>
          </div>
          <Glide className="pills" role="group" aria-label="وضعیت موجودی">
            {(Object.keys(TABS) as StockRow['state'][]).map((key) => (
              <button type="button" key={key} aria-pressed={tab === key} onClick={() => { setTab(key); setLimit(PAGE); }}>
                {TABS[key]} {number(data.rows.filter((r) => r.state === key).length)}
              </button>
            ))}
          </Glide>
          <div className="card">
            <input type="search" aria-label="جست‌وجوی کالا" placeholder="نام محصول، رنگ یا سایز…" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
            {listed.length === 0 ? <p className="muted">{search.trim() ? 'چیزی با این نام در این فهرست نیست.' : EMPTY[tab]}</p> : (
              <ul className="rows">
                {listed.slice(0, limit).map((r) => (
                  <li key={r.key}>
                    <div className="top">
                      <span>{image(r.key)}<bdi>{r.product}</bdi>{r.variation && <> — <bdi>{r.variation}</bdi></>}{all && <span className="muted"> · {r.storeName}</span>}</span>
                      <b>{figure(r)}</b>
                    </div>
                    <div className="meta">
                      <span className="muted">
                        {r.quantity !== null && r.daysLeft !== null && `موجودی ${number(r.quantity)} · `}
                        {r.sold > 0 ? `${number(r.sold)} فروش در ${number(data.window)} روز (روزی ${number(r.perDay)})` : `بدون فروش در ${number(data.window)} روز`}
                      </span>
                      {r.daysLeft !== null && r.daysLeft <= 365 && <span className="muted nowrap">تا حدود {goneOn(r.daysLeft)}</span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {listed.length > limit && <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
          </div>
        </>
      )}
    </>
  );
}

function Sections({ workspace, path, all }: { workspace: Workspace; path: string; all: boolean }) {
  const tabLink = useDeepLink<'days' | 'buy' | 'arrivals' | 'idle'>('tab', 'days', ['days', 'buy', 'arrivals', 'idle']);
  const tab = tabLink.value;
  const setTab = tabLink.set;
  return (
    <>
      <Glide className="pills" role="group" aria-label="بخش‌های موجودی">
        <button type="button" aria-pressed={tab === 'days'} onClick={() => setTab('days')}>روز باقی‌مانده</button>
        <button type="button" aria-pressed={tab === 'buy'} onClick={() => setTab('buy')}>پیشنهاد خرید</button>
        <button type="button" aria-pressed={tab === 'arrivals'} onClick={() => setTab('arrivals')}>سرعت فروش</button>
        <button type="button" aria-pressed={tab === 'idle'} onClick={() => setTab('idle')}>کالای راکد</button>
      </Glide>
      {tab === 'buy' ? <RestockList path={path} all={all} />
        : tab === 'idle' ? <ClearanceList key={`${tabLink.params.get('discount') ?? ''}:${tabLink.params.get('quantity') ?? ''}`} workspace={workspace} path={path} all={all} />
        : tab === 'arrivals' ? <ArrivalList workspace={workspace} path={path} all={all} />
          : <View path={path} all={all} />}
    </>
  );
}

export function StockPage({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="موجودی">{(path, all) => <Sections workspace={workspace} path={path} all={all} />}</StorePage>;
}
