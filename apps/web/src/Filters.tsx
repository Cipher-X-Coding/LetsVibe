import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, type Store, type Workspace } from './api';
import { DatePicker, jalaliText } from './DatePicker';
import { Status, useLoad } from './ui';

const PRESETS = {
  today: 'امروز', yesterday: 'دیروز', '7d': '۷ روز', '30d': '۳۰ روز',
  month: 'این ماه', lastMonth: 'ماه قبل', year: 'امسال', custom: 'بازهٔ دلخواه',
};
type Preset = keyof typeof PRESETS;

export const number = (v: number, decimals = 2) => v.toLocaleString('fa-IR', { maximumFractionDigits: decimals });
/** Toman and Rial are not written with fractions. */
export const amountIn = (currency: string | undefined) => (v: number) => number(v, currency === 'IR' ? 0 : 2);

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

/** Reloads every 30 seconds, so new orders show up within a minute. */
export function useLive<T>(load: () => Promise<T>) {
  const result = useLoad(load);
  const { reload } = result;
  useEffect(() => {
    const timer = setInterval(() => void reload(), 30_000);
    return () => clearInterval(timer);
  }, [reload]);
  return result;
}

// Kept while moving between pages.
const chosen = { preset: 'month' as Preset, from: '', to: '', compare: 'previous' as 'previous' | 'year', store: '' };

export function usePeriod() {
  const [value, setValue] = useState({ ...chosen, currency: '' });
  const set = useCallback((next: Partial<typeof value>) => setValue((v) => {
    const merged = { ...v, ...next };
    Object.assign(chosen, { preset: merged.preset, from: merged.from, to: merged.to, compare: merged.compare });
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
    <select aria-label="ارز" value={data.currency} onChange={(e) => onChange(e.target.value)}>
      {data.currencies.map((c) => <option key={c} value={c}>{c === 'IR' ? 'سفارش‌های تومان/ریال' : `سفارش‌های ${c}`}</option>)}
    </select>
  );
}

export function PeriodControls({ period, data, noCompare }: {
  period: ReturnType<typeof usePeriod>; data?: { currency: string; currencies: string[] }; noCompare?: boolean;
}) {
  const { preset, from, to, compare, set } = period;
  return (
    <>
      <div className="pills" role="group" aria-label="بازهٔ زمانی">
        {(Object.keys(PRESETS) as Preset[]).map((p) => (
          <button type="button" key={p} aria-pressed={preset === p} onClick={() => set({ preset: p })}>{PRESETS[p]}</button>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="controls">
          <DatePicker label="از" value={from} onChange={(v) => set({ from: v })} />
          <DatePicker label="تا" value={to} onChange={(v) => set({ to: v })} />
          {from && to && from > to && <span className="error">تاریخ شروع بعد از تاریخ پایان است.</span>}
        </div>
      )}
      <div className="controls">
        {!noCompare && (
          <div className="pills" role="group" aria-label="مقایسه با">
            <button type="button" aria-pressed={compare === 'previous'} onClick={() => set({ compare: 'previous' })}>دورهٔ قبل</button>
            <button type="button" aria-pressed={compare === 'year'} onClick={() => set({ compare: 'year' })}>سال قبل</button>
          </div>
        )}
        <CurrencySelect data={data} onChange={(currency) => set({ currency })} />
      </div>
      {!period.ready && <p className="muted">تاریخ شروع و پایان را انتخاب کنید.</p>}
    </>
  );
}

/** A page title with the store choice; `path` is the API prefix of the chosen store or of all of them. */
export function StorePage({ workspace, title, children }: {
  workspace: Workspace; title: string; children: (path: string, all: boolean) => ReactNode;
}) {
  const load = useCallback(() => api<Store[]>(`workspaces/${workspace.id}/stores`), [workspace.id]);
  const { data, error } = useLoad(load);
  const [selected, setSelected] = useState(chosen.store);
  const all = selected === 'all' && (data?.length ?? 0) > 1;
  const store = data?.find((s) => s.id === selected) ?? data?.[0];
  const id = all ? 'all' : store?.id;
  return (
    <>
      <div className="row">
        <h1>{title}</h1>
        {data && data.length > 1 && (
          <select className="narrow" aria-label="فروشگاه" value={id} onChange={(e) => { chosen.store = e.target.value; setSelected(e.target.value); }}>
            <option value="all">همهٔ فروشگاه‌ها</option>
            {data.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </div>
      <p className="print-only">{all ? 'همهٔ فروشگاه‌ها' : store?.name}</p>
      <Status error={error} loading={!data} />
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
