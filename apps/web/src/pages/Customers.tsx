import { useCallback, useState, type ReactNode } from 'react';
import { api, currencyName, type CustomerGroup, type Customers, type Workspace } from '../api';
import { jalaliText } from '../DatePicker';
import { download } from '../Export';
import { amountIn, Figure, Change, number, PeriodControls, range, StorePage, useLive, usePeriod } from '../Filters';
import { Glide, Select, Status, Help } from '../ui';
import { FirstProductList, SlippingList, TroubledList } from './Loyalty';
import { CustomerValue } from './CustomerValue';
import { useDeepLink } from '../DeepLink';

type Tab = 'overview' | 'value' | 'due' | 'slipping' | 'troubled' | 'first';

const monthName = (iso: string) => new Date(`${iso}T12:00:00Z`)
  .toLocaleDateString('fa-IR-u-ca-persian', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const bar = (share: number) => ({ '--share': `${Math.max(0, Math.min(100, share))}%` }) as React.CSSProperties;
const percent = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);
const BOUGHT = ['یک بار', 'دو بار', 'سه بار', 'چهار بار و بیشتر'];
const gapName = (upTo: number | null, before: number) => (upTo === null ? `بیش از ${number(before)} روز`
  : before === 0 ? `تا ${number(upTo)} روز` : `${number(before + 1)} تا ${number(upTo)} روز`);

function View({ workspace, path }: { workspace: Workspace; path: string }) {
  const hide = workspace.hideAmounts;
  const period = usePeriod();
  const { ready, query } = period;
  // The gateway group looked at; null is everyone.
  const [group, setGroup] = useState<string | null>(null);
  const asked = group === null ? query : `${query}&group=${encodeURIComponent(group)}`;
  const load = useCallback(async () => (ready ? api<Customers>(`${path}/customers?${asked}`) : undefined), [path, ready, asked]);
  const { data, error } = useLive(load);
  const [failed, setFailed] = useState('');
  // Names and numbers are only for those who may look customers up.
  const lookup = workspace.role === 'owner' || workspace.sections.includes('lookup');
  const tabs: [Tab, string][] = [['overview', 'نمای کلی'], ['value', 'LTV و RFM'], ...(lookup ? [['due', 'وقت خرید'], ['slipping', 'رو به رفتن'], ['troubled', 'پردردسر']] as [Tab, string][] : []), ['first', 'محصول اول']];
  const tabLink = useDeepLink<Tab>('tab', 'overview', tabs.map(([key]) => key));
  const tab = tabLink.value;
  const setTab = tabLink.set;
  const amount = amountIn(data?.currency);
  const money = data ? currencyName(data.shownCurrency) : '';

  const tile = (title: string, value: ReactNode, now: number, before: number) => (
    <div className="kpi">
      <span className="muted">{title}</span>
      <b>{value}</b>
      <span className="versus"><Change now={now} before={before} /></span>
    </div>
  );
  const body = () => {
    const { current, previous, secondPurchase } = data!;
    const returningShare = (s: typeof current) => (hide
      ? percent(s.returning.orders, s.new.orders + s.returning.orders)
      : percent(s.returning.sales!, s.new.sales! + s.returning.sales!));
    const again = data!.bought[1]! + data!.bought[2]! + data!.bought[3]!;
    const joined = data!.cohorts.filter((c) => c.customers > 0);
    const longest = Math.max(0, ...joined.map((c) => c.returned.length));
    const strongest = Math.max(1, ...joined.flatMap((c) => c.returned));
    return (
      <>
        <div className="lead">
          <p className="muted period">{range(data!.period)}<span> در برابر {range(data!.comparedPeriod)}</span></p>
          <Help>
            <p>«تازه» یعنی اولین خریدش در همین بازه بوده و «برگشتی» یعنی قبل از آن هم خریده است.</p>
            {current.unknown.orders > 0 && <p>{number(current.unknown.orders)} سفارش بدون موبایل و ایمیل است و شمرده نشده.</p>}
          </Help>
        </div>
        {data!.group !== null && (
          <p className="muted">فقط مشتریانی که اولین خریدشان از «{data!.groups.find((g) => g.key === data!.group)?.name}» بوده؛ همهٔ خریدهای بعدی‌شان هم، با هر درگاهی، حساب شده است.</p>
        )}
        <div className="card trend">
          <div className="metrics">
            {tile('مشتریان تازه', number(current.new.customers), current.new.customers, previous.new.customers)}
            {tile('مشتریان برگشتی', number(current.returning.customers), current.returning.customers, previous.returning.customers)}
            {tile(hide ? 'سهم برگشتی‌ها از سفارش' : 'سهم برگشتی‌ها از فروش', `${number(returningShare(current), 1)}٪`, returningShare(current), returningShare(previous))}
            {hide ? tile('سفارش برگشتی‌ها', number(current.returning.orders), current.returning.orders, previous.returning.orders)
              : tile(`خرید برگشتی‌ها (${money})`, <Figure value={current.returning.sales!} currency={data!.currency} />, current.returning.sales!, previous.returning.sales!)}
          </div>
        </div>

        {data!.total === 0 ? <div className="card"><p className="muted">هنوز مشتری‌ای با موبایل یا ایمیل ثبت نشده است.</p></div> : (
          <>
            <p className="muted">بخش‌های زیر: همهٔ سفارش‌ها{data!.since && ` از ${jalaliText(data!.since)}`}، مستقل از بازهٔ بالا</p>

            {data!.group === null && data!.groups.length > 0 && (
              <>
                <h2>مقایسهٔ دسته‌ها</h2>
                <div className="card scroll">
                  <table>
                    <thead>
                      <tr><th />{data!.groups.map((g) => <th key={g.key}>{g.name}</th>)}</tr>
                    </thead>
                    <tbody>
                      {([
                        ['مشتری', (g) => number(g.customers)],
                        ['سهم از مشتریان', (g) => `${number(g.share, 1)}٪`],
                        ['دوباره خریده‌اند', (g) => `${number(g.again, 1)}٪`],
                        ['نیمی تا خرید دوم', (g) => (g.medianDays === null ? '—' : `${number(g.medianDays)} روز`)],
                        ['تازه در این بازه', (g) => number(g.newCustomers)],
                        ['برگشتی در این بازه', (g) => number(g.returningCustomers)],
                        ...(hide ? [] : [
                          [`کل خرید (${money})`, (g: CustomerGroup) => amount(g.sales!)],
                          [`خرید هر مشتری (${money})`, (g: CustomerGroup) => amount(g.salesPerCustomer!)],
                        ] as const),
                      ] as readonly (readonly [string, (g: CustomerGroup) => string])[]).map(([title, value]) => (
                        <tr key={title}>
                          <th scope="row">{title}</th>
                          {data!.groups.map((g) => <td key={g.key}>{value(g)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="muted">هر مشتری فقط در یک دسته است: دسته‌ای که اولین خریدش از آن بوده. دسته‌ها همان «دسته‌بندی درگاه‌ها» در تنظیمات فروشگاه‌اند.</p>
                </div>
              </>
            )}

            <h2>گروه‌های مشتریان</h2>
            <div className="card">
              <ul className="rows">
                {data!.segments.map((s) => (
                  <li key={s.key}>
                    <div className="top"><span>{s.name}</span><b>{number(s.customers)} نفر</b></div>
                    <div className="bar" style={bar(s.share)} />
                    <div className="meta">
                      <span className="muted">{s.rule}</span>
                      <span className="muted">{number(s.share, 1)}٪{!hide && ` · ${amount(s.sales!)} ${money}`}</span>
                    </div>
                    {workspace.role === 'owner' && s.customers > 0 && (
                      <button type="button" className="link no-print" onClick={async () => {
                        try {
                          setFailed('');
                          await download(`/api/${path}/customers/export?${asked}&segment=${s.key}`);
                        } catch (e) {
                          setFailed((e as Error).message);
                        }
                      }}>دانلود فهرست با موبایل (اکسل)</button>
                    )}
                  </li>
                ))}
              </ul>
              {failed && <p className="error" role="alert">{failed}</p>}
              {workspace.role === 'owner' && <p className="muted">فهرست فقط کسانی را دارد که اطلاعاتشان رسیده است؛ «ارسال اطلاعات مشتری» باید در افزونه روشن باشد.</p>}
            </div>

            <div className="pair">
              <section>
                <h2>هر مشتری چند بار خریده</h2>
                <div className="card">
                  <ul className="rows">
                    {data!.bought.map((n, i) => (
                      <li key={BOUGHT[i]}>
                        <div className="top"><span>{BOUGHT[i]}</span><b>{number(n)} نفر</b></div>
                        <div className="bar" style={bar(percent(n, data!.total))} />
                        <div className="meta"><span className="muted">{number(percent(n, data!.total), 1)}٪</span></div>
                      </li>
                    ))}
                  </ul>
                  <p className="muted">{number(percent(again, data!.total), 1)}٪ مشتریان دوباره خریده‌اند. چند سفارش در یک روز یک خرید حساب می‌شود.</p>
                </div>
              </section>
              <section>
                <h2>فاصله تا خرید دوم</h2>
                <div className="card">
                  {secondPurchase.medianDays === null ? <p className="muted">هنوز کسی خرید دوم نداشته است.</p> : (
                    <>
                      <p>نیمی از خریدهای دوم تا <b>{number(secondPurchase.medianDays)} روز</b> بعد از خرید اول بوده است.</p>
                      <ul className="rows">
                        {secondPurchase.buckets.map((b, i) => (
                          <li key={i}>
                            <div className="top"><span>{gapName(b.upTo, secondPurchase.buckets[i - 1]?.upTo ?? 0)}</span><b>{number(b.customers)} نفر</b></div>
                            <div className="bar" style={bar(b.share)} />
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              </section>
            </div>

            <h2>تازه و برگشتی در هر ماه</h2>
            <div className="card scroll">
              <table>
                <thead>
                  <tr><th>ماه</th><th>تازه</th><th>برگشتی</th><th>سهم برگشتی‌ها</th>{!hide && <><th>خرید تازه‌ها ({money})</th><th>خرید برگشتی‌ها ({money})</th></>}</tr>
                </thead>
                <tbody>
                  {[...data!.trend].reverse().map((t) => {
                    const share = percent(t.returningCustomers, t.newCustomers + t.returningCustomers);
                    return (
                      <tr key={t.month}>
                        <th scope="row">{monthName(t.month)}</th>
                        <td>{number(t.newCustomers)}</td>
                        <td>{number(t.returningCustomers)}</td>
                        <td><span className="share" style={bar(share)}>{number(share, 1)}٪</span></td>
                        {!hide && <><td>{amount(t.newSales!)}</td><td>{amount(t.returningSales!)}</td></>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <h2>برگشت ماه‌به‌ماه</h2>
            <div className="card scroll">
              {longest === 0 ? <p className="muted">برای این جدول باید اولین خرید دست‌کم یک مشتری در ۱۲ ماه اخیر و پیش از ماه جاری باشد.</p> : (
                <table className="cohorts">
                  <thead>
                    <tr><th>اولین خرید</th><th>مشتری</th>{Array.from({ length: longest }, (_, i) => <th key={i}>ماه {number(i + 1)}</th>)}</tr>
                  </thead>
                  <tbody>
                    {joined.map((c) => (
                      <tr key={c.month}>
                        <th scope="row">{monthName(c.month)}</th>
                        <td>{number(c.customers)}</td>
                        {c.returned.map((share, i) => (
                          <td key={i}><span style={{ '--heat': `${Math.round((share / strongest) * 45)}%` } as React.CSSProperties}>{number(share, 1)}٪</span></td>
                        ))}
                        {Array.from({ length: longest - c.returned.length }, (_, i) => <td key={`empty${i}`} />)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <p className="muted">هر ردیف کسانی است که اولین خریدشان در آن ماه بوده؛ هر خانه می‌گوید چند درصدشان در ماه‌های بعد دوباره خریده‌اند. ماه جاری هنوز کامل نیست.</p>
          </>
        )}
      </>
    );
  };

  const filter = data && data.groups.length > 0 && (
        <Select label="دستهٔ درگاه" value={data.group === null ? 'all' : `g:${data.group}`}
              options={[['all', 'همهٔ دسته‌ها'], ...data.groups.map((g) => [`g:${g.key}`, g.name] as const)]}
              onChange={(v) => setGroup(v === 'all' ? null : v.slice(2))} />
  );

  return (
    <>
      <Glide className="pills" role="group" aria-label="بخش‌های مشتریان">
        {tabs.map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
      </Glide>
      {tab === 'overview' ? <PeriodControls period={period} data={data} extra={filter} /> : filter && <div className="toolbar">{filter}</div>}
      <Status error={error} loading={ready && !data} shape="figures" />
      {ready && data && tab === 'overview' && body()}
      {ready && data && tab === 'value' && <CustomerValue data={data} />}
      {(tab === 'due' || tab === 'slipping') && <SlippingList key={`${tab}:${asked}:${tabLink.params.get('rfm') ?? '0'}`} kind={tab} workspace={workspace} path={path} query={asked} />}
      {tab === 'troubled' && <TroubledList path={path} query={asked} />}
      {tab === 'first' && <FirstProductList workspace={workspace} path={path} query={asked} />}
    </>
  );
}

export function CustomersPage({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="مشتریان" shape="figures">{(path) => <View workspace={workspace} path={path} />}</StorePage>;
}
