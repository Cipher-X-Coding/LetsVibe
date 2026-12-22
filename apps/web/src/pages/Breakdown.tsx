import { useCallback, useState, Fragment } from 'react';
import { Link } from 'react-router';
import { api, currencyName, type Breakdown, type BreakdownRow, type Dimension, type Workspace } from '../api';
import { ExportBar } from '../Export';
import { amountIn, Change, number, PeriodControls, range, StorePage, useLive, usePeriod } from '../Filters';
import { Status, useNarrow } from '../ui';

const DIMENSIONS: Record<Dimension, { label: string; amount: string; quantity: string }> = {
  product: { label: 'محصول', amount: 'فروش خالص', quantity: 'تعداد' },
  category: { label: 'دسته', amount: 'فروش خالص', quantity: 'تعداد' },
  province: { label: 'استان', amount: 'فروش خالص', quantity: 'سفارش' },
  city: { label: 'شهر', amount: 'فروش خالص', quantity: 'سفارش' },
  payment: { label: 'درگاه پرداخت', amount: 'مبلغ دریافتی', quantity: 'سفارش' },
  shipping: { label: 'روش ارسال', amount: 'مبلغ دریافتی', quantity: 'سفارش' },
  coupon: { label: 'کوپن', amount: 'مبلغ تخفیف', quantity: 'سفارش' },
};
type Sort = 'amount' | 'quantity' | 'items' | 'change' | `group:${number}`;
const PAGE = 50;

function View({ workspace, path }: { workspace: Workspace; path: string }) {
  const hide = workspace.hideAmounts;
  const period = usePeriod();
  const [by, setBy] = useState<Dimension>('product');
  const [sort, setSort] = useState<Sort>(hide ? 'quantity' : 'amount');
  const [open, setOpen] = useState<string[]>([]);
  const [limit, setLimit] = useState(PAGE);
  const [search, setSearch] = useState('');
  const narrow = useNarrow();
  const { ready, query } = period;
  const load = useCallback(async () => (ready ? api<Breakdown>(`${path}/breakdown?by=${by}&${query}`) : undefined), [path, ready, by, query]);
  const { data, error } = useLive(load);
  // The previous dimension's rows must not show under the new headings.
  const shown = data?.by === by ? data : undefined;

  const amount = amountIn(data?.currency);
  const money = data ? currencyName(data.shownCurrency) : '';
  const names = DIMENSIONS[by];
  // Without amounts the change and the share are those of the quantity.
  const [now, before] = hide ? ['quantity', 'previousQuantity'] as const : ['amount', 'previousAmount'] as const;
  const change = (r: BreakdownRow) => (r[before] ? (r[now] - r[before]) / Math.abs(r[before]) : -Infinity);
  const groups = shown?.groups ?? [];
  const value = (r: BreakdownRow) => {
    if (sort === 'change') return change(r);
    if (sort.startsWith('group:')) return r.groups?.[Number(sort.slice(6))] ?? 0;
    return r[sort as 'amount' | 'quantity' | 'items'] ?? 0;
  };
  const ordered = (rows: BreakdownRow[]) => [...rows].sort((a, b) => value(b) - value(a) || b[now] - a[now]);
  // Persian and Arabic keyboards, and the half-space, must not hide a match.
  const plain = (text: string) => text.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c]+/g, '').toLowerCase();
  const wanted = plain(search);
  const found = (shown?.rows ?? []).filter((r) => !wanted || [r, ...(r.children ?? [])].some((x) => plain(x.name).includes(wanted)));
  const toggle = (key: string) => setOpen(open.includes(key) ? open.filter((k) => k !== key) : [...open, key]);
  const unit = by === 'product' || by === 'category' ? 'عدد' : 'سفارش';
  const sorts: [Sort, string][] = [
    ...(hide ? [] : [['amount', names.amount] as [Sort, string]]),
    ['quantity', groups.length ? 'تعداد کل' : names.quantity],
    ...(by === 'payment' ? [['items', 'تعداد کالا'] as [Sort, string]] : []),
    ...groups.map((g, i) => [`group:${i}`, g] as [Sort, string]),
    ['change', 'تغییر'],
  ];
  /** A row as a phone shows it: the main figure beside the name, the rest under it. */
  const item = (r: BreakdownRow, child?: boolean) => (
    <>
      <div className="top">
        {r.children && !child
          ? <button type="button" className="sort" aria-expanded={open.includes(r.key)} onClick={() => toggle(r.key)}>{open.includes(r.key) ? '▾' : '◂'} {r.name}</button>
          : <span>{r.name}</span>}
        <b>{hide ? `${number(r.quantity)} ${unit}` : amount(r.amount)}</b>
      </div>
      {!hide && <div className="bar" style={{ '--share': `${Math.max(0, Math.min(100, r.share))}%` } as React.CSSProperties} />}
      <div className="meta">
        <span className="muted">
          {!hide && `${number(r.quantity)} ${unit}`}
          {by === 'payment' && `${hide ? '' : ' · '}${number(r.items!)} کالا`}
          {!hide && ` · سهم ${number(r.share, 1)}٪`}
          {!hide && by === 'coupon' && ` · فروش ${amount(r.sales!)}`}
        </span>
        <Change now={r[now]} before={r[before]} />
      </div>
      {groups.length > 0 && (
        <div className="tags">{groups.map((g, i) => <span className="badge" key={g}>{g} {number(r.groups![i]!)}</span>)}</div>
      )}
    </>
  );
  const heading = (key: Sort, text: string) => (
    <th aria-sort={sort === key ? 'descending' : undefined}>
      <button type="button" className="sort" onClick={() => setSort(key)}>{text}{sort === key && ' ▾'}</button>
    </th>
  );
  const cells = (r: BreakdownRow) => (
    <>
      {!hide && <td>{amount(r.amount)}</td>}
      <td>{number(r.quantity)}</td>
      {by === 'payment' && <td>{number(r.items!)}</td>}
      {groups.map((g, i) => <td key={g}>{number(r.groups![i]!)}</td>)}
      {!hide && by === 'coupon' && <td>{amount(r.sales!)}</td>}
      {!hide && <td><span className="share" style={{ '--share': `${Math.max(0, Math.min(100, r.share))}%` } as React.CSSProperties}>{number(r.share, 1)}٪</span></td>}
      <td><Change now={r[now]} before={r[before]} /></td>
    </>
  );

  return (
    <>
      <PeriodControls period={period} data={data} actions={ready && shown && (
        <ExportBar workspace={workspace} path={path} query={query} files prepare={() => setLimit(Infinity)} />
      )} />
      <div className="pills" role="group" aria-label="تفکیک بر اساس">
        {(Object.keys(DIMENSIONS) as Dimension[]).map((d) => (
          <button type="button" key={d} aria-pressed={by === d} onClick={() => { setBy(d); setLimit(PAGE); setOpen([]); setSearch(''); if (sort === 'items' || sort.startsWith('group:')) setSort(hide ? 'quantity' : 'amount'); }}>{DIMENSIONS[d].label}</button>
        ))}
      </div>
      <Status error={error} loading={ready && !shown} />
      {ready && shown && (
        <>
          <h2 className="print-only">فروش به تفکیک {names.label}</h2>
          <p className="muted">{range(shown.period)} · مقایسه با {range(shown.comparedPeriod)}</p>
          {(shown.rows.length > 8 || search || (narrow && shown.rows.length > 1)) && (
            <div className="finder no-print">
              {(shown.rows.length > 8 || search) && (
                <input type="search" aria-label={`جست‌وجوی ${names.label}`} placeholder={`جست‌وجوی ${names.label}…`} value={search}
                  onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
              )}
              {narrow && (
                <select className="narrow" aria-label="مرتب‌سازی" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  {sorts.map(([key, text]) => <option key={key} value={key}>مرتب: {text}</option>)}
                </select>
              )}
            </div>
          )}
          <div className="card scroll">
            {found.length === 0 ? <p className="muted">{wanted ? 'چیزی با این نام پیدا نشد.' : 'در این بازه داده‌ای نیست.'}</p> : narrow ? (
              <ul className="rows">
                {ordered(found).slice(0, limit).map((row) => (
                  <li key={row.key}>
                    {item(row)}
                    {open.includes(row.key) && row.children && (
                      <ul className="rows">{ordered(row.children).map((c) => <li key={c.key}>{item(c, true)}</li>)}</ul>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>{names.label}</th>
                    {!hide && heading('amount', `${names.amount} (${money})`)}
                    {heading('quantity', groups.length ? 'تعداد کل' : names.quantity)}
                    {by === 'payment' && heading('items', 'تعداد کالا')}
                    {groups.map((g, i) => <Fragment key={g}>{heading(`group:${i}`, g)}</Fragment>)}
                    {!hide && by === 'coupon' && <th>فروش کالای این سفارش‌ها</th>}
                    {!hide && <th>سهم</th>}
                    {heading('change', 'تغییر')}
                  </tr>
                </thead>
                <tbody>
                  {ordered(found).slice(0, limit).map((row) => {
                    const expanded = open.includes(row.key);
                    return (
                      <Fragment key={row.key}>
                        <tr>
                          <th scope="row">
                            {row.children ? (
                              <button type="button" className="sort" aria-expanded={expanded}
                                onClick={() => toggle(row.key)}>
                                {expanded ? '▾' : '◂'} {row.name}
                              </button>
                            ) : row.name}
                          </th>
                          {cells(row)}
                        </tr>
                        {expanded && ordered(row.children!).map((child) => (
                          <tr className="child" key={child.key}><th scope="row">{child.name}</th>{cells(child)}</tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
            {found.length > limit && (
              <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>نمایش بیشتر ({number(found.length - limit)} مورد دیگر)</button>
            )}
          </div>
          {!hide && narrow && found.length > 0 && <p className="muted">مبلغ‌ها: {names.amount} ({money})</p>}
          {groups.length > 0 && <p className="muted">ستون‌های {groups.map((g) => `«${g}»`).join('، ')} تعداد فروخته‌شده از هر محصول به تفکیک دستهٔ درگاه پرداخت است.</p>}
          {by === 'category' && <p className="muted">محصولی که چند دسته دارد در هر دسته کامل شمرده می‌شود؛ پس جمع سهم‌ها می‌تواند بیش از ۱۰۰٪ باشد.</p>}
          {!hide && shown.unallocatedRefunds > 0 && (
            <p className="muted">{amount(shown.unallocatedRefunds)} {money} مرجوعی بدون مشخص‌کردن کالا ثبت شده و از هیچ ردیفی کم نشده است.</p>
          )}
        </>
      )}
    </>
  );
}

export function BreakdownPage({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="تفکیک فروش">{(path) => <View workspace={workspace} path={path} />}</StorePage>;
}
