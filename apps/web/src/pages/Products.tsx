import { useCallback, useState } from 'react';
import { api, currencyName, type Breakdown, type BreakdownRow, type Returns, type SearchRef, type Workspace } from '../api';
import { BuyersDialog, buyerRef, canSeeBuyers } from '../buyers';
import { amountIn, Change, number, range, useLive } from '../Filters';
import { Status, Help } from '../ui';

interface Props { workspace: Workspace; path: string; ready: boolean; query: string; hide: boolean }

const bar = (share: number) => ({ '--share': `${Math.max(0, Math.min(100, share))}%` }) as React.CSSProperties;
const PAGE = 30;
/** Fewer pieces than this before and a drop says nothing. */
const ENOUGH = 3;
/** A product that lost at least this much of its pieces is called falling. */
const DROP = 0.3;
const VIEWS = { share: 'سهم فروش', falling: 'رو به افت', returns: 'مرجوعی' };
const CLASSES = [
  { name: 'پرفروش‌ها', note: 'محصولاتی که با هم ۸۰٪ فروش را می‌سازند', upTo: 0.8 },
  { name: 'میانه‌ها', note: '۱۵٪ بعدی فروش', upTo: 0.95 },
  { name: 'کم‌فروش‌ها', note: '۵٪ آخر فروش', upTo: Infinity },
];

export function ProductReport(props: Props) {
  const [view, setView] = useState<keyof typeof VIEWS>('share');
  return (
    <>
      <div className="pills no-print" role="group" aria-label="نوع تحلیل">
        {(Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map((v) => (
          <button type="button" key={v} aria-pressed={view === v} onClick={() => setView(v)}>{VIEWS[v]}</button>
        ))}
      </div>
      <h2 className="print-only">{VIEWS[view]}</h2>
      {view === 'returns' ? <ReturnsView {...props} /> : <SalesView {...props} view={view} />}
    </>
  );
}

/** Both views read the product breakdown, so their figures agree with it. */
function SalesView({ workspace, path, ready, query, hide, view }: Props & { view: 'share' | 'falling' }) {
  const load = useCallback(async () => (ready ? api<Breakdown>(`${path}/breakdown?by=product&${query}`) : undefined), [path, ready, query]);
  const { data, error } = useLive(load);
  const [chosen, setChosen] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [buyer, setBuyer] = useState<SearchRef>();
  const maySeeBuyers = canSeeBuyers(workspace);
  const buyerLabel = (row: BreakdownRow) => {
    const ref = maySeeBuyers ? (row.ref ?? buyerRef(row.key, path)) : undefined;
    return ref
      ? <button type="button" className="sort buyer-open" onClick={() => setBuyer(ref)}>{row.name}<small> · خریداران</small></button>
      : row.name;
  };
  if (!ready || !data) return <Status error={error} loading={ready} />;

  const amount = amountIn(data.currency);
  const money = currencyName(data.shownCurrency);
  // Without amounts, products are ranked by pieces.
  const figure = (r: BreakdownRow) => (hide ? r.quantity : r.amount!);
  const sold = data.rows.filter((r) => figure(r) > 0).sort((a, b) => figure(b) - figure(a));
  const whole = sold.reduce((t, r) => t + figure(r), 0);
  const classes = CLASSES.map(() => [] as BreakdownRow[]);
  let before = 0;
  for (const r of sold) {
    // A product belongs where its sales begin, so the one that crosses a line stays above it.
    classes[CLASSES.findIndex((c) => before / whole < c.upTo)]!.push(r);
    before += figure(r);
  }
  const falling = data.rows
    .filter((r) => r.previousQuantity >= ENOUGH && r.quantity <= r.previousQuantity * (1 - DROP))
    .sort((a, b) => (hide ? (b.previousQuantity - b.quantity) - (a.previousQuantity - a.quantity)
      : (b.previousAmount! - b.amount!) - (a.previousAmount! - a.amount!)));
  const listed = view === 'falling' ? falling : classes[chosen]!;

  return (
    <>
      <Status error={error} loading={false} />
      <div className="lead"><p className="muted">{range(data.period)}{view === 'falling' && ` · مقایسه با ${range(data.comparedPeriod)}`}</p>{view === 'falling' && <Help><p>محصولاتی که در دورهٔ قبل دست‌کم {number(ENOUGH)} عدد فروخته‌اند و تعدادشان {number(DROP * 100)}٪ یا بیشتر کم شده. تمام‌شدن موجودی هم می‌تواند دلیلش باشد.</p></Help>}</div>
      {view === 'share' && (
        <div className="card">
          <ul className="rows">
            {CLASSES.map((c, i) => {
              const part = classes[i]!.reduce((t, r) => t + figure(r), 0);
              return (
                <li key={c.name}>
                  <button type="button" className="link" aria-pressed={chosen === i} onClick={() => { setChosen(i); setLimit(PAGE); }}>
                    {c.name}: {number(classes[i]!.length)} محصول
                  </button>
                  <div className="bar" style={bar(whole ? (part / whole) * 100 : 0)} />
                  <div className="meta">
                    <span className="muted">{hide ? c.note.replace('فروش', 'تعداد فروخته‌شده') : c.note}</span>
                    <span className="muted">{number(whole ? (part / whole) * 100 : 0, 1)}٪</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {view === 'share' && <h2>{CLASSES[chosen]!.name}</h2>}
      <div className="card">
        {listed.length === 0 ? <p className="muted">{view === 'falling' ? 'در این مقایسه محصولی افت جدی نداشته است.' : 'محصولی در این گروه نیست.'}</p> : (
          <ul className="rows">
            {listed.slice(0, limit).map((r) => (
              <li key={r.key}>
                <div className="top"><span>{buyerLabel(r)}</span><b>{number(r.quantity)} عدد</b></div>
                <div className="meta">
                  <span className="muted">
                    {view === 'falling' && `قبلاً ${number(r.previousQuantity)} عدد`}
                    {!hide && `${view === 'falling' ? ' · ' : ''}${amount(r.amount!)} ${money}`}
                    {view === 'falling' && !hide && ` از ${amount(r.previousAmount!)}`}
                  </span>
                  <Change now={r.quantity} before={r.previousQuantity} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {listed.length > limit && <button type="button" className="link no-print" onClick={() => setLimit(limit + PAGE)}>بیشتر</button>}
      </div>
      {buyer && <BuyersDialog key={`${buyer.kind}:${buyer.store}:${buyer.id}`} workspace={workspace} item={buyer} onClose={() => setBuyer(undefined)} />}
    </>
  );
}

function ReturnsView({ path, ready, query }: Props) {
  const load = useCallback(async () => (ready ? api<Returns>(`${path}/returns?${query}`) : undefined), [path, ready, query]);
  const { data, error } = useLive(load);
  const [open, setOpen] = useState('');
  if (!ready || !data) return <Status error={error} loading={ready} />;

  const figures = (r: { sold: number; returned: number; rate: number }) => (
    <>
      <div className="bar" style={bar(r.rate)} />
      <div className="meta"><span className="muted">{number(r.returned)} از {number(r.sold)} عدد</span></div>
    </>
  );
  return (
    <>
      <Status error={error} loading={false} />
      <div className="lead">
      <p className="muted">
        {range(data.period)} · از {number(data.total.sold)} عدد فروخته‌شده، {number(data.total.returned)} عدد ({number(data.total.rate, 1)}٪) برگشته است.
      </p>
      <Help>
        <p>مرجوعیِ کالاهایی است که در این بازه فروخته شده‌اند، هر وقت که برگشته باشند؛ پس عدد بازه‌های تازه هنوز بالا می‌رود.</p>
        {data.unattributed > 0 && <p>{number(data.unattributed)} سفارش فقط مبلغ برگشتی دارد و معلوم نیست کدام کالا بوده؛ برای دیده‌شدن، در ووکامرس تعداد مرجوعی را روی همان کالا بنویسید.</p>}
      </Help>
      </div>
      <div className="card">
        {data.products.length === 0 ? <p className="muted">از فروش این بازه کالایی مرجوع نشده است.</p> : (
          <ul className="rows">
            {data.products.map((p) => (
              <li key={p.key}>
                <div className="top"><span>{p.name}</span><b>{number(p.rate, 1)}٪</b></div>
                {figures(p)}
                {p.variations.length > 0 && (
                  <button type="button" className="link no-print" aria-expanded={open === p.key} onClick={() => setOpen(open === p.key ? '' : p.key)}>
                    {open === p.key ? 'بستن' : 'به تفکیک متغیر'}
                  </button>
                )}
                {open === p.key && (
                  <ul className="rows">
                    {p.variations.map((v) => (
                      <li key={v.name}><div className="top"><span>{v.name}</span><b>{number(v.rate, 1)}٪</b></div>{figures(v)}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {data.total.returned > 0 && data.attributes.map((a) => (
        <section key={a.name}>
          <h2>به تفکیک {a.name}</h2>
          <div className="card">
            <ul className="rows">
              {a.values.filter((v) => v.returned > 0).map((v) => (
                <li key={v.name}><div className="top"><span>{v.name}</span><b>{number(v.rate, 1)}٪</b></div>{figures(v)}</li>
              ))}
              {a.values.every((v) => v.returned === 0) && <li className="muted">مرجوعی ندارد.</li>}
            </ul>
          </div>
        </section>
      ))}
    </>
  );
}
