import { useCallback, useState, type ReactNode } from 'react';
import { useImages } from '../Thumb';
import { CategoryShares } from '../CategoryShares';
import { api, currencyName, type Profit, type ProfitFigures, type Workspace } from '../api';
import { Spark, whole } from '../Chart';
import { amountIn, Change, Figure, number, PeriodControls, range, StorePage, useLive, usePeriod } from '../Filters';
import { Select, Status, Help } from '../ui';

const bar = (share: number) => ({ '--share': `${Math.max(0, Math.min(100, share))}%` }) as React.CSSProperties;
const PAGE = 30;
const SORTS = { most: 'بیشترین سود', thin: 'کمترین حاشیه', unknown: 'بدون قیمت خرید' };

function View({ path }: { path: string }) {
  const image = useImages(path);
  const period = usePeriod();
  const { ready, query } = period;
  // The gateway group looked at; null is everything.
  const [group, setGroup] = useState<string | null>(null);
  const asked = group === null ? query : `${query}&group=${encodeURIComponent(group)}`;
  const load = useCallback(async () => (ready ? api<Profit>(`${path}/profit?${asked}`) : undefined), [path, ready, asked]);
  const { data, error } = useLive(load);
  const [sort, setSort] = useState<keyof typeof SORTS>('most');
  const [open, setOpen] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const amount = amountIn(data?.currency);
  const money = data ? currencyName(data.shownCurrency) : '';

  const tile = (title: string, value: ReactNode, now: number, before: number, trend: number[]) => (
    <div className="kpi">
      <span className="muted">{title}</span>
      <b>{value}</b>
      <span className="versus"><Change now={now} before={before} /></span>
      <Spark values={trend} />
    </div>
  );
  const figures = (f: ProfitFigures) => (f.costedSales ? (
    <>
      <div className="bar" style={bar(f.margin)} />
      <div className="meta">
        <span className="muted">فروش {amount(f.costedSales)} · خرید {amount(f.cost)}{f.fee > 0 && ` · کارمزد ${amount(f.fee)}`} · {number(f.quantity)} عدد</span>
        <span className="muted nowrap">حاشیه {number(f.margin, 1)}٪</span>
      </div>
      {f.unknownQuantity > 0 && <div className="meta"><span className="muted">{number(f.unknownQuantity)} عدد دیگر قیمت خرید ندارد و حساب نشده.</span></div>}
    </>
  ) : <div className="meta"><span className="muted">{number(f.quantity)} عدد · فروش {amount(f.sales)} {money}</span></div>);
  const value = (f: ProfitFigures) => (f.costedSales ? `${amount(f.profit)} ${money}` : 'نامشخص');

  const body = () => {
    const { current, previous } = data!;
    const days = whole(data!.series, data!.period.to);
    const listed = sort === 'most' ? data!.products.filter((p) => p.costedSales)
      : sort === 'thin' ? data!.products.filter((p) => p.costedSales).sort((a, b) => a.margin - b.margin)
        : data!.products.filter((p) => p.unknownQuantity > 0).sort((a, b) => b.unknownSales - a.unknownSales);
    return (
      <>
        <div className="lead">
          <p className="muted period">{range(data!.period)}<span> در برابر {range(data!.comparedPeriod)}</span></p>
          <Help>
            <p>سود ناخالصِ کالاهای فروخته‌شده در این بازه: مبلغ فروش (بعد از تخفیف، بدون مالیات و هزینهٔ ارسال) منهای قیمت خرید. مرجوعی از همان فروش کم شده است.</p>
            {current.feeAll > 0 && (
              <p>کارمزد درگاه‌ها هم از سود کم شده است: {amount(current.fee)} {money}.
                {Math.round(current.feeAll - current.fee) > 0 && ` کل کارمزد این بازه ${amount(current.feeAll)} ${money} است؛ سهم کالاهای بدون قیمت خرید از سود کم نشده.`}</p>
            )}
            <p>کارمزد از مبلغ پرداختی هر سفارش (با ارسال و مالیات، منهای مرجوعی) حساب می‌شود. اگر مالیات درگاه هم وارد شده باشد، با کارمزد جمع و کم می‌شود. درصدها را مالک در «فروشگاه‌ها»، تنظیمات فروشگاه، وارد می‌کند.</p>
          </Help>
        </div>
        {data!.group !== null && <p className="muted">فقط سفارش‌هایی که با درگاه‌های «{data!.groups.find((g) => g.key === data!.group)?.name}» پرداخت شده‌اند.</p>}
        <div className="card trend">
          <div className="metrics">
            {tile(`${current.feeAll > 0 ? 'سود بعد از کارمزد' : 'سود ناخالص'} (${money})`, <Figure value={current.profit} currency={data!.currency} />, current.profit, previous.profit, days.map((d) => d.profit))}
            {tile('حاشیهٔ سود', `${number(current.margin, 1)}٪`, current.margin, previous.margin, days.map((d) => (d.costedSales ? (d.profit / d.costedSales) * 100 : 0)))}
            {tile(`فروش حساب‌شده (${money})`, <Figure value={current.costedSales} currency={data!.currency} />, current.costedSales, previous.costedSales, days.map((d) => d.costedSales))}
            {tile(`قیمت خرید آن (${money})`, <Figure value={current.cost} currency={data!.currency} />, current.cost, previous.cost, days.map((d) => d.cost))}
          </div>
        </div>

        {(current.unknownQuantity > 0 || current.estimatedShare > 0 || current.zeroQuantity > 0 || current.bareRefunds > 0) && (
          <div className="card warnings">
            <ul>
              {current.unknownQuantity > 0 && (
                <li>{number(current.unknownQuantity)} عدد قیمت خرید ندارد.
                  {!current.costedSales && ' اگر قیمت خرید در سایت ثبت شده، افزونهٔ ۰٫۶٫۰ را نصب و «ارسال دوبارهٔ سفارش‌های قبلی» را بزنید.'}</li>
              )}
              {current.estimatedShare > 0 && <li>{number(current.estimatedShare, 1)}٪ فروش «برآوردی» است.</li>}
              {current.zeroQuantity > 0 && <li>{number(current.zeroQuantity)} عدد قیمت خرید «صفر» دارد.</li>}
              {current.bareRefunds > 0 && <li>{amount(current.bareRefunds)} {money} برگشتیِ بدون کالا</li>}
            </ul>
            <Help>
              {current.unknownQuantity > 0 && <p>کالای بدون قیمت خرید ({amount(current.unknownSales)} {money} فروش) در سود نیامده است.</p>}
              {current.estimatedShare > 0 && <p>«برآوردی» یعنی سفارش قدیمی بوده و با قیمت خرید فعلی محاسبه شده.</p>}
              {current.zeroQuantity > 0 && <p>اگر قیمت خرید واقعاً صفر نیست، آن را در سایت درست کنید.</p>}
              {current.bareRefunds > 0 && <p>مبلغی که بدون مشخص کردن کالا برگشت داده شده، از سود کل کم شده است.</p>}
            </Help>
          </div>
        )}

        <div className="pair">
        {data!.group === null && data!.groups.length > 0 && (
          <section>
            <h2>سود به تفکیک دستهٔ درگاه</h2>
            <div className="card">
              <ul className="rows">
                {data!.groups.map((g) => (
                  <li key={g.key}>
                    <div className="top"><span>{g.name}</span><b>{value(g)}</b></div>
                    {figures(g)}
                    {g.previousProfit !== 0 && <div className="meta"><span className="muted">نسبت به دورهٔ قبل</span><Change now={g.profit} before={g.previousProfit} /></div>}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {data!.gateways.length > 0 && (
          <section>
            <h2>سود هر درگاه</h2>
            <div className="card">
              <ul className="rows">
                {data!.gateways.map((g) => (
                  <li key={g.key}>
                    <div className="top"><span>{g.name}</span><b>{value(g)}</b></div>
                    {figures(g)}
                    <div className="meta">
                      <span className="muted">
                        {g.percent === 0 ? 'بدون کارمزد' : `کارمزد ${g.percent === null ? 'متفاوت' : `${number(g.percent, 2)}٪`}: ${amount(g.feeAll)} ${money}`}
                      </span>
                      {g.previousProfit !== 0 && <Change now={g.profit} before={g.previousProfit} />}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
        </div>

        <CategoryShares rows={data!.memberShares ?? []} />

        <h2>محصولات</h2>
        <div className="pills no-print" role="group" aria-label="ترتیب">
          {(Object.keys(SORTS) as (keyof typeof SORTS)[]).map((s) => (
            <button type="button" key={s} aria-pressed={sort === s} onClick={() => { setSort(s); setLimit(PAGE); }}>{SORTS[s]}</button>
          ))}
        </div>
        <div className="card">
          {listed.length === 0 ? <p className="muted">{sort === 'unknown' ? 'همهٔ کالاهای فروخته‌شده قیمت خرید دارند.' : 'در این بازه محصولی با قیمت خرید فروخته نشده است.'}</p> : (
            <ul className="rows">
              {listed.slice(0, limit).map((p) => (
                <li key={p.key}>
                  <div className="top">
                    <span>{image(p.key)}{p.name}</span>
                    <b>{sort === 'unknown' ? `${number(p.unknownQuantity)} عدد` : value(p)}</b>
                  </div>
                  {sort !== 'unknown' && figures(p)}
                  {sort !== 'unknown' && p.previousProfit !== 0 && <div className="meta"><span className="muted">نسبت به دورهٔ قبل</span><Change now={p.profit} before={p.previousProfit} /></div>}
                  {p.variations.length > 0 && (
                    <button type="button" className="link no-print" aria-expanded={open === p.key} onClick={() => setOpen(open === p.key ? '' : p.key)}>
                      {open === p.key ? 'بستن' : 'به تفکیک متغیر'}
                    </button>
                  )}
                  {open === p.key && (
                    <ul className="rows">
                      {p.variations.filter((v) => sort !== 'unknown' || v.unknownQuantity > 0).map((v) => (
                        <li key={v.name}>
                          <div className="top"><span>{v.name}</span><b>{sort === 'unknown' ? `${number(v.unknownQuantity)} عدد` : value(v)}</b></div>
                          {sort !== 'unknown' && figures(v)}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
          {listed.length > limit && <button type="button" className="link no-print" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
        </div>
      </>
    );
  };

  return (
    <>
      <PeriodControls period={period} data={data} extra={data && data.groups.length > 0 && (
        <Select label="دستهٔ درگاه" value={data.group === null ? 'all' : `g:${data.group}`}
              options={[['all', 'همهٔ دسته‌ها'], ...data.groups.map((g) => [`g:${g.key}`, g.name] as const)]}
              onChange={(v) => { setGroup(v === 'all' ? null : v.slice(2)); setLimit(PAGE); }} />
      )} />
      <Status error={error} loading={ready && !data} shape="figures" />
      {ready && data && body()}
    </>
  );
}

export function ProfitPage({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="سود" shape="figures">{(path) => <View path={path} />}</StorePage>;
}
