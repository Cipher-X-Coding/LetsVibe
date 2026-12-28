import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import {
  api, currencyName, ORDER_STATUSES, type Amount, type SearchCard, type SearchKind, type SearchRef, type SearchResults, type Workspace,
} from './api';
import { number } from './Filters';
import { Icon, type IconName } from './icons';
import { secret } from './privacy';
import { Status } from './ui';
import { searchRefPath } from './DeepLink';

export interface PageLink { to: string; label: string; icon: IconName; words: string }

const KINDS: Record<SearchKind, string> = {
  order: 'سفارش‌ها', customer: 'مشتریان', product: 'محصولات', variation: 'تنوع‌ها', category: 'دسته‌ها',
  coupon: 'کوپن‌ها', city: 'شهرها', province: 'استان‌ها', gateway: 'درگاه‌ها', shipping: 'روش‌های ارسال',
};
/** What a result's count counts; goods are counted in pieces. */
const UNITS: Partial<Record<SearchKind, string>> = {
  customer: 'خرید', city: 'سفارش', province: 'سفارش', gateway: 'سفارش', shipping: 'سفارش', coupon: 'سفارش', category: 'سفارش',
};
const ONE: Record<SearchKind, string> = {
  order: 'سفارش', customer: 'مشتری', product: 'محصول', variation: 'تنوع', category: 'دسته',
  coupon: 'کوپن', city: 'شهر', province: 'استان', gateway: 'درگاه', shipping: 'روش ارسال',
};
const RECENT = 'ravand-searches';

/** The same letters and digits however they were typed; one letter stays one, so places in the text stay put. */
const ALIKE: Record<string, string> = { ي: 'ی', ى: 'ی', ك: 'ک', ة: 'ه', ؤ: 'و', أ: 'ا', إ: 'ا', آ: 'ا', '\u200c': ' ' };
export const same = (text: string) => text.toLowerCase()
  .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 0xf))
  .replace(/[يىكةؤأإآ\u200c]/g, (c) => ALIKE[c]!);

/** The text with the searched words marked. */
function Marked({ text, query }: { text: string; query: string }) {
  const hay = same(text);
  const spans: [number, number][] = [];
  for (const word of same(query).replace('#', '').split(/\s+/).filter(Boolean)) {
    const at = hay.indexOf(word);
    if (at >= 0) spans.push([at, at + word.length]);
  }
  if (!spans.length || hay.length !== text.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let done = 0;
  for (const [from, to] of spans.sort((a, b) => a[0] - b[0])) {
    if (from < done) continue;
    parts.push(text.slice(done, from), <mark key={from}>{text.slice(from, to)}</mark>);
    done = to;
  }
  return <>{parts}{text.slice(done)}</>;
}

const money = (m: Amount) => `${secret(number(m.amount, ['IRT', 'IRR'].includes(m.currency) ? 0 : 2))} ${currencyName(m.currency)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('fa-IR', { dateStyle: 'medium' });

/** The two sides of a result or of a row of a card. */
function Sides({ row, query, unit = 'عدد' }: {
  row: { title: string; subtitle?: string; phone?: string; status?: string; date?: string; money?: Amount; count?: number }; query: string; unit?: string;
}) {
  const under = [row.subtitle, row.status && (ORDER_STATUSES[row.status] ?? row.status), row.date && day(row.date)].filter(Boolean).join(' · ');
  return (
    <>
      <span><span><Marked text={row.title} query={query} /></span>{under && <small><Marked text={under} query={query} /></small>}
        {row.phone && <small dir="ltr">{row.phone}</small>}</span>
      {(row.money || row.count !== undefined) && (
        <span>
          {row.money && <span>{money(row.money)}</span>}
          {row.count !== undefined && <small>{number(row.count)} {unit}</small>}
        </span>
      )}
    </>
  );
}

export function SearchCardView({ path, item, onOpen }: { path: string; item: SearchRef; onOpen: (ref: SearchRef) => void }) {
  const [card, setCard] = useState<SearchCard>();
  const [error, setError] = useState('');
  useEffect(() => {
    let stale = false;
    setCard(undefined);
    setError('');
    api<SearchCard>(`${path}/item?${new URLSearchParams({ kind: item.kind, store: item.store, id: item.id })}`)
      .then((found) => { if (!stale) setCard(found); }, (e: Error) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [path, item.kind, item.store, item.id]);
  if (!card) return <Status error={error} loading />;
  return (
    <>
      <h2>{card.title}</h2>
      <p className="muted">{ONE[card.kind]} · {card.store}</p>
      <dl className="facts">
        {card.facts.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.money ? money(f.money) : f.date ? day(f.date) : f.status ? ORDER_STATUSES[f.status] ?? f.status
              : f.count !== undefined ? number(f.count) : f.label === 'موبایل' ? <a href={`tel:${f.text}`} dir="ltr">{f.text}</a> : f.text}</dd>
          </div>
        ))}
      </dl>
      {card.lists.map((list) => (
        <Fragment key={list.title}>
          <h3>{list.title}</h3>
          {list.rows.map((row, i) => (row.ref
            ? <button type="button" className="search-row" key={i} onClick={() => onOpen(row.ref!)}><Sides row={row} query="" /></button>
            : <div className="search-row" key={i}><Sides row={row} query="" /></div>))}
        </Fragment>
      ))}
    </>
  );
}

/** One field for everything: what the stores sent, grouped by what it is, and the app's own pages. */
export function Search({ workspace, pages, open, setOpen }: {
  workspace: Workspace; pages: PageLink[]; open: boolean; setOpen: (open: boolean) => void;
}) {
  const path = `workspaces/${workspace.id}/search`;
  const [text, setText] = useState('');
  const [kind, setKind] = useState<SearchKind>();
  const [results, setResults] = useState<SearchResults & { query: string; kind?: SearchKind }>();
  const [error, setError] = useState('');
  const [trail, setTrail] = useState<SearchRef[]>([]);
  const [chosen, setChosen] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const query = text.trim();
  const item = trail.at(-1);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      // By the key's place, so it also works with a Persian keyboard.
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') { e.preventDefault(); setOpen(true); }
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, [setOpen]);

  useEffect(() => {
    const box = dialog.current!;
    if (open && !box.open) box.showModal();
    else if (!open && box.open) box.close();
  }, [open]);

  useEffect(() => {
    setError('');
    if (!query) { setResults(undefined); return; }
    let stale = false;
    const timer = setTimeout(() => {
      api<SearchResults>(`${path}?${new URLSearchParams({ q: query, ...(kind ? { kind } : {}) })}`)
        .then((found) => { if (!stale) { setResults({ ...found, query, kind }); setError(''); } },
          (e: Error) => { if (!stale) setError(e.message); });
    }, 200);
    return () => { stale = true; clearTimeout(timer); };
  }, [path, query, kind]);

  useEffect(() => setChosen(0), [results]);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [item, kind]);

  let recent: string[] = [];
  try { recent = JSON.parse(localStorage.getItem(RECENT) ?? '[]') as string[]; } catch { /* storage may be blocked */ }
  const remember = () => {
    if (!query) return;
    try { localStorage.setItem(RECENT, JSON.stringify([query, ...recent.filter((r) => r !== query)].slice(0, 6))); } catch { /* as above */ }
  };
  const show = (ref: SearchRef) => { remember(); setTrail((t) => [...t, ref]); };
  const go = (to: string) => { setOpen(false); navigate(to); };

  const words = same(query).split(/\s+/).filter(Boolean);
  const links = kind ? [] : pages.filter((p) => !query || words.every((w) => same(`${p.label} ${p.words}`).includes(w)));
  const groups = query ? results?.groups ?? [] : [];
  // What the arrow keys walk through, in the order shown.
  const actions = [...groups.flatMap((g) => g.hits.map((h) => () => show(h))), ...links.map((p) => () => go(p.to))];
  const waiting = !!query && (results?.query !== query || results.kind !== kind);
  let index = 0;
  const row = (key: string, children: ReactNode) => {
    const at = index++;
    return (
      <button type="button" key={key} className={`search-row ${at === chosen ? 'chosen' : ''}`} onClick={actions[at]} onPointerMove={() => setChosen(at)}>
        {children}
      </button>
    );
  };

  function keys(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && actions.length) {
      e.preventDefault();
      const next = (chosen + step + actions.length) % actions.length;
      setChosen(next);
      body.current?.querySelectorAll('.search-row')[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      actions[chosen]?.();
    }
  }

  return (
    <dialog ref={dialog} className="search no-print" aria-label="جست‌وجو" onClose={() => setOpen(false)}
      // Escape steps back out of a card before it closes the search.
      onCancel={(e) => { if (item) { e.preventDefault(); setTrail((t) => t.slice(0, -1)); } }}
      onClick={(e) => { if (e.target === dialog.current) setOpen(false); }}>
      <div className="search-head">
        {item ? (
          <>
            <button type="button" onClick={() => setTrail((t) => t.slice(0, -1))}>بازگشت</button>
            <span className="spacer" />
          </>
        ) : (
          <input type="search" autoFocus value={text} maxLength={100} aria-label="جست‌وجو" enterKeyHint="search"
            placeholder="مشتری، موبایل، محصول، رنگ، شمارهٔ سفارش…" onKeyDown={keys}
            onChange={(e) => { setText(e.target.value); setKind(undefined); }} />
        )}
        <button type="button" onClick={() => setOpen(false)}>بستن</button>
      </div>
      {!item && query && (kind || groups.length > 1) && (
        <div className="search-kinds" role="group" aria-label="نوع نتیجه">
          <button type="button" aria-pressed={!kind} onClick={() => setKind(undefined)}>همه</button>
          {kind
            ? <button type="button" aria-pressed>{KINDS[kind]}</button>
            : groups.map((g) => <button type="button" key={g.kind} onClick={() => setKind(g.kind)}>{KINDS[g.kind]} {number(g.total)}</button>)}
        </div>
      )}
      <div className="search-body" ref={body}>
        {open && item && <SearchCardView key={`${item.kind}:${item.store}:${item.id}`} path={path} item={item} onOpen={show} />}
        {!item && (
          <>
            {!query && recent.length > 0 && (
              <>
                <h3>جست‌وجوهای اخیر</h3>
                <div className="search-kinds">{recent.map((r) => <button type="button" key={r} onClick={() => setText(r)}>{r}</button>)}</div>
              </>
            )}
            <Status error={error} loading={waiting && !error && !results} />
            {groups.map((g) => (
              <Fragment key={g.kind}>
                <h3>{KINDS[g.kind]}{g.guessed && ' (شبیه آنچه نوشتید)'}</h3>
                {g.hits.map((h) => row(`${h.store}:${h.id}`, <Sides row={h} query={query} unit={UNITS[g.kind]} />))}
                {g.total > g.hits.length && (
                  kind ? <p className="muted">{number(g.hits.length)} نتیجهٔ اول از {number(g.total)}؛ برای دقیق‌تر شدن، بیشتر بنویسید.</p>
                    : <button type="button" className="link" onClick={() => setKind(g.kind)}>همهٔ {number(g.total)} نتیجه</button>
                )}
              </Fragment>
            ))}
            {links.length > 0 && <h3>صفحه‌ها</h3>}
            {links.map((p) => row(p.to, <span><span><Marked text={p.label} query={query} /></span></span>))}
            {query && !waiting && !error && !groups.length && !links.length && (
              <p className="muted">چیزی پیدا نشد. املای دیگر یا بخشی از نام، موبایل یا شمارهٔ سفارش را امتحان کنید.</p>
            )}
            {!query && <p className="muted">دست‌کم دو حرف یا یک شماره بنویسید. محصول‌ها و تنوع‌هایی پیدا می‌شوند که دست‌کم یک بار فروخته شده‌اند.</p>}
          </>
        )}
      </div>
    </dialog>
  );
}

/** A shareable card URL; the API still applies the same section and store checks. */
export function SearchItemPage({ workspace }: { workspace: Workspace }) {
  const { kind, store, id } = useParams();
  const navigate = useNavigate();
  const valid = !!kind && Object.hasOwn(KINDS, kind) && !!store && !!id;
  if (!valid) return <Navigate to="/" replace />;
  const item: SearchRef = { kind: kind as SearchKind, store: store!, id: id! };
  const path = `workspaces/${workspace.id}/search`;
  return (
    <div className="card search-item">
      <button type="button" className="link no-print" onClick={() => navigate(-1)}>← بازگشت</button>
      <SearchCardView path={path} item={item} onOpen={(next) => navigate(searchRefPath(next))} />
    </div>
  );
}
