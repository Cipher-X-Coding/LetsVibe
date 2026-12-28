import { useCallback, useEffect, useLayoutEffect, useRef, useState, Fragment } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { fly } from '../celebrate';
import { BuyersDialog, buyerRef, canSeeBuyers } from '../buyers';
import type { SearchRef } from '../api';
import { useImages } from '../Thumb';
import { api, currencyName, type Breakdown, type BreakdownRow, type Dimension, type Workspace } from '../api';
import { ExportBar } from '../Export';
import { Icon } from '../icons';
import { amountIn, Change, number, PeriodControls, range, StorePage, useLive, usePeriod } from '../Filters';
import { Glide, Select, Status, useNarrow, Help } from '../ui';
import { GatewayReport, TogetherReport } from './Orders';
import { ProductReport } from './Products';
import { SourceReportView } from './Sources';

const DIMENSIONS: Record<Dimension, { label: string; amount: string; quantity: string }> = {
  product: { label: 'محصول', amount: 'فروش خالص', quantity: 'تعداد' },
  attribute: { label: 'رنگ و سایز', amount: 'فروش خالص', quantity: 'تعداد' },
  category: { label: 'دسته', amount: 'فروش خالص', quantity: 'تعداد' },
  province: { label: 'استان', amount: 'فروش خالص', quantity: 'سفارش' },
  city: { label: 'شهر', amount: 'فروش خالص', quantity: 'سفارش' },
  payment: { label: 'درگاه پرداخت', amount: 'مبلغ دریافتی', quantity: 'سفارش' },
  shipping: { label: 'روش ارسال', amount: 'مبلغ دریافتی', quantity: 'سفارش' },
  coupon: { label: 'کوپن', amount: 'مبلغ تخفیف', quantity: 'سفارش' },
};
type Sort = 'amount' | 'quantity' | 'items' | 'change' | `group:${number}`;
const PAGE = 50;
/** Reports about whole orders, shown as tabs beside the breakdowns. */
const ORDER_TABS = { source: 'از کجا آمد', insight: 'تحلیل محصول', success: 'موفقیت درگاه', together: 'خرید با هم' };
type Tab = Dimension | keyof typeof ORDER_TABS;

/** «مشکی» rather than «کیف - مشکی» under the product's own heading; names across stores end with the store's. */
function variationName(name: string, product: string) {
  const store = product.match(/ — [^—]*$/)?.[0] ?? '';
  const end = store && name.endsWith(store) ? store.length : 0;
  const start = `${product.slice(0, product.length - end)} - `;
  return name.startsWith(start) ? name.slice(start.length, name.length - end) : name;
}

/** How one product's pieces in a gateway group split between that group's gateways. */
function Split({ product, group, gateways, amount, money, done }: {
  product: string; group: string; gateways: { name: string; quantity: number; amount?: number }[];
  amount?: (v: number) => string; money: string; done: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current!.showModal(); }, []);
  const total = gateways.reduce((sum, g) => sum + g.quantity, 0);
  const share = (quantity: number) => (total > 0 ? Math.round((quantity / total) * 1000) / 10 : 0);
  return (
    // A tap beside the card lands on the dialog itself.
    <dialog ref={dialog} className="card split no-print" aria-label={`${group}: ${product}`} onClose={done}
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div>
        <h2>{group}</h2>
        <p className="muted">{product} · {number(total)} عدد</p>
        <ul className="rows">
          {gateways.map((g) => (
            <li key={g.name}>
              <div className="top"><span>{g.name}</span><b>{number(g.quantity)} عدد</b></div>
              <div className="bar" style={{ '--share': `${Math.max(0, Math.min(100, share(g.quantity)))}%` } as React.CSSProperties} />
              <div className="meta">
                <span className="muted">سهم {number(share(g.quantity), 1)}٪</span>
                {amount && g.amount !== undefined && <span className="muted">{amount(g.amount)} {money}</span>}
              </div>
            </li>
          ))}
        </ul>
        <button type="button" className="primary" onClick={() => dialog.current!.close()}>بستن</button>
      </div>
    </dialog>
  );
}

function View({ workspace, path }: { workspace: Workspace; path: string }) {
  const hide = workspace.hideAmounts;
  const period = usePeriod();
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get('tab') === 'source' ? 'source' : 'product'));
  const extra = tab === 'source' || tab === 'insight' || tab === 'success' || tab === 'together';
  const by: Dimension = extra ? 'product' : tab;
  const [sort, setSort] = useState<Sort>(hide ? 'quantity' : 'amount');
  const [open, setOpen] = useState<string[]>([]);
  const [limit, setLimit] = useState(PAGE);
  const [search, setSearch] = useState('');
  const narrow = useNarrow();
  const { ready, query } = period;
  const load = useCallback(async () => (ready && !extra ? api<Breakdown>(`${path}/breakdown?by=${by}&${query}`) : undefined), [path, ready, extra, by, query]);
  const { data, error } = useLive(load);
  // The previous dimension's rows must not show under the new headings.
  const shown = !extra && data?.by === by ? data : undefined;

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
  // Attributes are looked at one at a time: adding colours to sizes would count every item twice.
  const [chosen, setChosen] = useState('');
  const attribute = by === 'attribute' ? shown?.rows.find((r) => r.key === chosen) ?? shown?.rows[0] : undefined;
  const all = by === 'attribute' ? attribute?.children ?? [] : shown?.rows ?? [];
  const found = all.filter((r) => !wanted || [r, ...(r.children ?? [])].some((x) => plain(x.name).includes(wanted)));
  const toggle = (key: string) => setOpen(open.includes(key) ? open.filter((k) => k !== key) : [...open, key]);

  // One product on its own. It is part of the address, so the phone's back button returns to the list.
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const focus = by === 'product' && !extra ? params.get('product') : null;
  const product = shown?.rows.find((r) => r.key === focus);
  const variations = product?.children?.map((c) => ({
    ...c,
    name: variationName(c.name, product.name),
    share: product[now] > 0 ? Math.round((c[now] / product[now]) * 1000) / 10 : 0,
  }));
  const listed = focus ? variations ?? [] : found;
  const openable = (r: BreakdownRow) => by === 'product' && !focus && !!r.children;
  // The picture travels with the product, there and back.
  const flight = useRef<{ key: string; src: string; from: DOMRect }>(undefined);
  const lift = (key: string, holder: Element | null) => {
    const picture = holder?.querySelector<HTMLImageElement>('img.thumb');
    flight.current = picture ? { key, src: picture.src, from: picture.getBoundingClientRect() } : undefined;
  };
  const land = (holder: Element | null) => {
    const picture = holder?.querySelector<HTMLElement>('img.thumb');
    if (flight.current && picture) fly(flight.current.src, flight.current.from, picture);
    flight.current = undefined;
  };
  const openProduct = (r: BreakdownRow) => (openable(r) ? (e: React.MouseEvent) => {
    lift(r.key, e.currentTarget);
    listScroll.current = window.scrollY;
    setParams({ product: r.key }, { state: 'from-list' });
  } : undefined);
  const back = () => {
    if (focus) lift(focus, document.querySelector('.card.focused'));
    if (location.state === 'from-list') void navigate(-1);
    else setParams({}, { replace: true });
  };
  // The product starts at the top; returning lands where the list was left.
  const listScroll = useRef(0);
  useLayoutEffect(() => {
    if (focus) {
      window.scrollTo(0, 0);
      const card = document.querySelector<HTMLElement>('.card.focused');
      // Its own entrance would move the place the picture is heading for.
      if (flight.current && card) card.style.animation = 'none';
      land(card);
    } else {
      requestAnimationFrame(() => {
        window.scrollTo(0, listScroll.current);
        if (flight.current) land(document.querySelector(`[data-row="${CSS.escape(flight.current.key)}"]`));
      });
    }
  }, [focus]);
  const [split, setSplit] = useState<{ row: BreakdownRow; index: number }>();
  const [buyer, setBuyer] = useState<SearchRef>();
  const maySeeBuyers = canSeeBuyers(workspace);
  const buyerButton = (r: BreakdownRow) => {
    if (by !== 'product' || !maySeeBuyers) return null;
    const ref = r.ref ?? buyerRef(r.key, path);
    if (!ref) return null;
    return <button type="button" className="link buyer-link" onClick={(e) => {
      e.stopPropagation();
      setBuyer(ref);
    }}>خریداران</button>;
  };
  /** A group's figure, which opens its gateways; the row behind it must not react to the same tap. */
  const groupFigure = (r: BreakdownRow, index: number, className: string, content: React.ReactNode) => (r.gateways?.[index]?.length
    ? <button type="button" className={`${className} opens`} aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); setSplit({ row: r, index }); }}>{content}</button>
    : <span className={className}>{content}</span>);
  const unit = by === 'product' || by === 'attribute' || by === 'category' ? 'عدد' : 'سفارش';
  const sorts: [Sort, string][] = [
    ...(hide ? [] : [['amount', names.amount] as [Sort, string]]),
    ['quantity', groups.length ? 'تعداد کل' : names.quantity],
    ...(by === 'payment' ? [['items', 'تعداد کالا'] as [Sort, string]] : []),
    ...groups.map((g, i) => [`group:${i}`, g] as [Sort, string]),
    ['change', 'تغییر'],
  ];
  /** A row as a phone shows it: the main figure beside the name, the rest under it. */
  const image = useImages(path);
  /** Only products and their variations have pictures. */
  const picture = (r: BreakdownRow) => (by === 'product' ? image(r.key) : null);
  const label = (r: BreakdownRow) => {
    if (openable(r)) return <span className="product-label"><button type="button" className="sort">{picture(r)}{r.name} <span className="muted count">{number(r.children!.length)} متغیر ‹</span></button>{buyerButton(r)}</span>;
    if (!r.children || by === 'product') return <span>{picture(r)}{r.name}{buyerButton(r)}</span>;
    return <button type="button" className="sort expand" aria-expanded={open.includes(r.key)} onClick={() => toggle(r.key)}><Icon name="chevron" size={14} /> {r.name}</button>;
  };
  const item = (r: BreakdownRow) => (
    <>
      <div className="top">
        {label(r)}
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
        <div className="tags">{groups.map((g, i) => <Fragment key={g}>{groupFigure(r, i, 'badge', `${g} ${number(r.groups![i]!)}`)}</Fragment>)}</div>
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
      {groups.map((g, i) => <td key={g}>{groupFigure(r, i, 'figure', number(r.groups![i]!))}</td>)}
      {!hide && by === 'coupon' && <td>{amount(r.sales!)}</td>}
      {!hide && <td><span className="share" style={{ '--share': `${Math.max(0, Math.min(100, r.share))}%` } as React.CSSProperties}>{number(r.share, 1)}٪</span></td>}
      <td><Change now={r[now]} before={r[before]} /></td>
    </>
  );

  const tabs = ([...Object.keys(DIMENSIONS), ...Object.keys(ORDER_TABS)] as Tab[])
    .map((d) => [d, d === 'source' || d === 'insight' || d === 'success' || d === 'together' ? ORDER_TABS[d] : DIMENSIONS[d].label] as const);
  const choose = (d: Tab) => {
    if (focus) setParams({}, { replace: true });
    setTab(d); setLimit(PAGE); setOpen([]); setSearch('');
    if (sort === 'items' || sort.startsWith('group:')) setSort(hide ? 'quantity' : 'amount');
  };

  return (
    <>
      <PeriodControls period={period} data={data} noCompare={tab === 'together'} extra={(
        <Select label="تفکیک بر اساس" className="narrow-only" icon="breakdown" value={tab} options={tabs} onChange={choose} />
      )} actions={ready && shown && (
        <ExportBar workspace={workspace} path={path} query={query} files prepare={() => setLimit(Infinity)} />
      )} />
      <Glide className="pills wide-only" role="group" aria-label="تفکیک بر اساس">
        {tabs.map(([d, label]) => <button type="button" key={d} aria-pressed={tab === d} onClick={() => choose(d)}>{label}</button>)}
      </Glide>
      {tab === 'source' && <SourceReportView path={path} ready={ready} query={query} hide={hide} />}
      {tab === 'insight' && <ProductReport workspace={workspace} path={path} ready={ready} query={query} hide={hide} />}
      {tab === 'success' && <GatewayReport path={path} ready={ready} query={query} hide={hide} />}
      {tab === 'together' && <TogetherReport path={path} ready={ready} query={query} hide={hide} />}
      <Status error={extra ? '' : error} loading={ready && !extra && !shown} />
      {ready && shown && (
        <>
          <h2 className="print-only">فروش به تفکیک {names.label}</h2>
          <div className="lead">
          <p className="muted">{range(shown.period)} · مقایسه با {range(shown.comparedPeriod)}</p>
          {(groups.length > 0 || by === 'attribute' || by === 'category') && (
            <Help>
              {groups.length > 0 && <p>ستون‌های {groups.map((g) => `«${g}»`).join('، ')} تعداد فروخته‌شده از هر محصول به تفکیک دستهٔ درگاه پرداخت است. برای دیدن سهم هر درگاه، روی عدد بزنید.</p>}
              {by === 'attribute' && <p>فقط کالاهای متغیر شمرده می‌شوند{!hide && '؛ سهم هر مقدار از فروش کالاهایی است که همین ویژگی را دارند'}. سفارش‌های قبل از افزونهٔ ۰٫۵ بعد از «ارسال دوبارهٔ سفارش‌های قبلی» در تنظیمات افزونه دیده می‌شوند.</p>}
              {by === 'category' && <p>محصولی که چند دسته دارد در هر دسته کامل شمرده می‌شود؛ پس جمع سهم‌ها می‌تواند بیش از ۱۰۰٪ باشد.</p>}
            </Help>
          )}
        </div>
          {by === 'attribute' && shown.rows.length > 1 && (
            <Glide className="pills no-print" role="group" aria-label="ویژگی">
              {shown.rows.map((r) => (
                <button type="button" key={r.key} aria-pressed={r === attribute} onClick={() => { setChosen(r.key); setLimit(PAGE); setSearch(''); }}>{r.name}</button>
              ))}
            </Glide>
          )}
          {attribute && <p className="print-only">{attribute.name}</p>}
          {focus && (
            <>
              <button type="button" className="back-to-list no-print" onClick={back}>→ همهٔ محصولات</button>
              {product && <div className="card focused"><ul className="rows"><li>{item({ ...product, children: undefined })}</li></ul></div>}
              {variations && <p className="muted">متغیرهای این محصول{!hide && '؛ سهم هر متغیر از فروش همین محصول است'}</p>}
            </>
          )}
          {(focus ? narrow && listed.length > 1 : all.length > 8 || search || (narrow && all.length > 1)) && (
            <div className="finder no-print">
              {!focus && (all.length > 8 || search) && (
                <input type="search" aria-label={`جست‌وجوی ${names.label}`} placeholder={`جست‌وجوی ${names.label}…`} value={search}
                  onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
              )}
              {narrow && (
                <Select label="مرتب‌سازی" prefix="مرتب: " value={sort} options={sorts} onChange={setSort} />
              )}
            </div>
          )}
          <div className="card scroll">
            {listed.length === 0 ? <p className="muted">{focus ? (product ? 'این محصول متغیری ندارد.' : 'این محصول در این بازه فروشی ندارد.') : wanted ? 'چیزی با این نام پیدا نشد.' : by === 'attribute' ? 'در این بازه فروشی با رنگ، سایز یا ویژگی دیگر ثبت نشده است.' : 'در این بازه داده‌ای نیست.'}</p> : narrow ? (
              <ul className="rows">
                {ordered(listed).slice(0, limit).map((row) => (
                  <li key={row.key} data-row={row.key} className={openable(row) ? 'open' : undefined} onClick={openProduct(row)}>
                    {item(row)}
                    {by !== 'product' && open.includes(row.key) && row.children && (
                      <ul className="rows">{ordered(row.children).map((c) => <li key={c.key}>{item(c)}</li>)}</ul>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>{focus ? 'متغیر' : attribute?.name ?? names.label}</th>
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
                  {ordered(listed).slice(0, limit).map((row) => (
                    <Fragment key={row.key}>
                      <tr data-row={row.key} className={openable(row) ? 'open' : undefined} onClick={openProduct(row)}>
                        <th scope="row">{label(row)}</th>
                        {cells(row)}
                      </tr>
                      {by !== 'product' && open.includes(row.key) && row.children && ordered(row.children).map((child) => (
                        <tr className="child" key={child.key}><th scope="row">{child.name}</th>{cells(child)}</tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            )}
            {listed.length > limit && (
              <button type="button" className="link" onClick={() => setLimit(limit + PAGE)}>نمایش بیشتر ({number(listed.length - limit)} مورد دیگر)</button>
            )}
          </div>
          {!hide && narrow && listed.length > 0 && <p className="muted">مبلغ‌ها: {names.amount} ({money})</p>}
          {split && (
            <Split product={split.row.name} group={groups[split.index]!} gateways={split.row.gateways![split.index]!}
              amount={hide ? undefined : amount} money={money} done={() => setSplit(undefined)} />
          )}
          {buyer && <BuyersDialog key={`${buyer.kind}:${buyer.store}:${buyer.id}`} workspace={workspace} item={buyer} onClose={() => setBuyer(undefined)} />}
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
