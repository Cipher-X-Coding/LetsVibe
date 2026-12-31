import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, type Store, type Workspace } from './api';
import { DatePicker, jalaliText } from './DatePicker';
import { secret } from './privacy';
import { refreshers } from './pull';
import { Option, Popover, Select, Status, useLoad, type Shape } from './ui';

const PRESETS = {
  today: 'امروز', yesterday: 'دیروز', '7d': '۷ روز', '30d': '۳۰ روز',
  month: 'این ماه', lastMonth: 'ماه قبل', year: 'امسال', custom: 'بازهٔ دلخواه',
};
type Preset = keyof typeof PRESETS;

export const number = (v: number, decimals = 2) => v.toLocaleString('fa-IR', { maximumFractionDigits: decimals });
/** Toman and Rial are not written with fractions. */
export const amountIn = (currency: string | undefined) => (v: number) => secret(number(v, currency === 'IR' ? 0 : 2));

/** Millions and billions in words, so a figure is read at a glance; smaller ones in full. */
export const brief = (v: number, currency?: string) => {
  const size = Math.abs(v);
  // Hidden amounts do not say their size either.
  if (size >= 1e9) return secret(`${number(v / 1e9, 2)} میلیارد`);
  if (size >= 1e6) return secret(`${number(v / 1e6, 1)} میلیون`);
  return amountIn(currency)(v);
};

/** A short figure that shows itself in full when tapped. */
export function Figure({ value, currency }: { value: number; currency?: string }) {
  const [full, setFull] = useState(false);
  const short = brief(value, currency);
  const long = amountIn(currency)(value);
  if (short === long) return <>{long}</>;
  return <button type="button" className="figure-exact" data-copy={value} title={long} onClick={() => setFull(!full)}>{full ? long : short}</button>;
}

export function Change({ now, before, lowerIsBetter }: { now: number; before: number; lowerIsBetter?: boolean }) {
  if (!before) return <span className="muted change">—</span>;
  const change = ((now - before) / Math.abs(before)) * 100;
  const good = lowerIsBetter ? change < 0 : change > 0;
  return (
    <span className={`change ${Math.abs(change) < 0.05 ? 'muted' : good ? 'up' : 'down'}`}>
      {change > 0 ? '▲' : change < 0 ? '▼' : ''} {number(Math.abs(change), 1)}٪
    </span>
  );
}

export const range = (r: { from: string; to: string }) =>
  (r.from === r.to ? jalaliText(r.from) : `${jalaliText(r.from)} تا ${jalaliText(r.to)}`);

/** Reloads every 30 seconds by default; the TV display asks for a faster refresh. */
export function useLive<T>(load: () => Promise<T>, interval = 30_000) {
  const result = useLoad(load);
  const { reload } = result;
  useEffect(() => {
    const timer = setInterval(() => void reload(), interval);
    refreshers.add(reload);
    return () => { clearInterval(timer); refreshers.delete(reload); };
  }, [reload, interval]);
  return result;
}

// Kept while moving between pages, and on this device for the next visit.
const chosen = { preset: '30d' as Preset, from: '', to: '', compare: 'previous' as 'previous' | 'year', store: '' };
try {
  const kept = JSON.parse(localStorage.getItem('filters') ?? '{}') as Partial<Record<keyof typeof chosen, string>>;
  if (kept.preset && Object.hasOwn(PRESETS, kept.preset)) chosen.preset = kept.preset as Preset;
  if (kept.compare === 'year') chosen.compare = kept.compare;
  for (const key of ['from', 'to', 'store'] as const) if (typeof kept[key] === 'string') chosen[key] = kept[key];
} catch { /* storage may be blocked in an iframe, or hold something else */ }
const keep = () => {
  try { localStorage.setItem('filters', JSON.stringify(chosen)); } catch { /* as above */ }
};

export function usePeriod() {
  const [value, setValue] = useState({ ...chosen, currency: '' });
  const set = useCallback((next: Partial<typeof value>) => setValue((v) => {
    const merged = { ...v, ...next };
    Object.assign(chosen, { preset: merged.preset, from: merged.from, to: merged.to, compare: merged.compare });
    keep();
    return merged;
  }), []);
  const { preset, from, to, compare, currency } = value;
  const ready = preset !== 'custom' || (!!from && !!to && from <= to);
  const query = new URLSearchParams({ preset, compare });
  if (preset === 'custom') { query.set('from', from); query.set('to', to); }
  if (currency) query.set('currency', currency);
  return { ...value, set, ready, query: query.toString() };
}

export function CurrencySelect({ data, onChange }: { data?: { currency: string; currencies: string[] }; onChange: (v: string) => void }) {
  if (!data || data.currencies.length < 2) return null;
  return (
    <Select label="ارز" value={data.currency} onChange={onChange}
      options={data.currencies.map((c) => [c, c === 'IR' ? 'سفارش‌های تومان/ریال' : `سفارش‌های ${c}`] as const)} />
  );
}

const COMPARE = { previous: 'دورهٔ قبل', year: 'سال قبل' };

/** The period, what it is compared with, and the page's actions, in one row. */
export function PeriodControls({ period, data, noCompare, actions, extra }: {
  period: ReturnType<typeof usePeriod>; data?: { currency: string; currencies: string[] }; noCompare?: boolean; actions?: ReactNode; extra?: ReactNode;
}) {
  const { preset, from, to, compare, set } = period;
  const chosenRange = preset === 'custom' && period.ready ? range({ from, to }) : PRESETS[preset];
  return (
    <>
      <div className="toolbar filters">
        <Popover icon="calendar" label={chosenRange} title="بازهٔ زمانی" className="periods">
          {(close) => (
            <>
              <div className="options">
                {(Object.keys(PRESETS) as Preset[]).map((p) => (
                  <Option key={p} chosen={preset === p} onClick={() => { set({ preset: p }); if (p !== 'custom') close(); }}>{PRESETS[p]}</Option>
                ))}
              </div>
              {preset === 'custom' && (
                <div className="custom">
                  <DatePicker label="از" value={from} onChange={(v) => set({ from: v })} />
                  <DatePicker label="تا" value={to} onChange={(v) => set({ to: v })} />
                  {from && to && from > to && <span className="error">تاریخ شروع بعد از تاریخ پایان است.</span>}
                </div>
              )}
            </>
          )}
        </Popover>
        {!noCompare && (
          <Popover icon="compare" label={<><span className="long">مقایسه با </span>{COMPARE[compare]}</>} name={`مقایسه با ${COMPARE[compare]}`} title="مقایسه با">
            {(close) => (
              <div className="options">
                {(Object.keys(COMPARE) as (keyof typeof COMPARE)[]).map((c) => (
                  <Option key={c} chosen={compare === c} onClick={() => { set({ compare: c }); close(); }}>{COMPARE[c]}</Option>
                ))}
              </div>
            )}
          </Popover>
        )}
        <CurrencySelect data={data} onChange={(currency) => set({ currency })} />
        {extra}
        {actions && <div className="actions">{actions}</div>}
      </div>
      {!period.ready && <p className="muted">تاریخ شروع و پایان را انتخاب کنید.</p>}
    </>
  );
}

/** A page title with the store choice; `path` is the API prefix of the chosen store or of all of them. */
export function StorePage({ workspace, title, shape, children }: {
  workspace: Workspace; title: string; shape?: Shape; children: (path: string, all: boolean) => ReactNode;
}) {
  const load = useCallback(() => api<Store[]>(`workspaces/${workspace.id}/stores`), [workspace.id]);
  const { data, error } = useLoad(load);
  const [selected, setSelected] = useState(chosen.store);
  const all = selected === 'all' && (data?.length ?? 0) > 1;
  const store = data?.find((s) => s.id === selected) ?? data?.[0];
  const id = all ? 'all' : store?.id;
  return (
    <>
      <div className="row head">
        <h1>{title}</h1>
        {data && data.length > 1 && (
          <Select label="فروشگاه" icon="stores" value={id ?? ''} onChange={(v) => { chosen.store = v; keep(); setSelected(v); }}
            options={[['all', 'همهٔ فروشگاه‌ها'] as const, ...data.map((x) => [x.id, x.name] as const)]} />
        )}
      </div>
      <p className="print-only">{all ? 'همهٔ فروشگاه‌ها' : store?.name}</p>
      <Status error={error} loading={!data} shape={shape} />
      {data?.length === 0 && (
        <div className="card empty">
          <p className="muted">هنوز فروشگاهی در دسترس نیست.</p>
          <Link to="/stores">فروشگاه‌ها</Link>
        </div>
      )}
      {id && <div key={id}>{children(`workspaces/${workspace.id}/stores/${id}`, all)}</div>}
    </>
  );
}
