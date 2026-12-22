import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { MONTHS, dayNumber, toJalali } from '../../../api/src/reports/jalali';
import { api, currencyName, type Report, type Metrics, type Store, type Workspace } from '../api';
import { Chart } from '../Chart';
import { DatePicker, jalaliText } from '../DatePicker';
import { Status, useLoad } from '../ui';

const PRESETS = {
  today: 'امروز', yesterday: 'دیروز', '7d': '۷ روز', '30d': '۳۰ روز',
  month: 'این ماه', lastMonth: 'ماه قبل', year: 'امسال', custom: 'بازهٔ دلخواه',
};
type Preset = keyof typeof PRESETS;
const UNITS = { '': 'خودکار', day: 'روزانه', week: 'هفتگی', month: 'ماهانه', year: 'سالانه' };

type Key = keyof Metrics;
const MAIN: [Key, string][] = [['netSales', 'فروش خالص کالا'], ['total', 'کل مبلغ دریافتی'], ['orders', 'تعداد سفارش'], ['averageOrder', 'میانگین سبد']];
const MORE: [Key, string][] = [['items', 'تعداد اقلام'], ['discount', 'تخفیف'], ['refunds', 'مرجوعی'], ['tax', 'مالیات'], ['shipping', 'هزینهٔ ارسال']];
const COUNTS: Key[] = ['orders', 'items'];

const number = (v: number, decimals = 2) => v.toLocaleString('fa-IR', { maximumFractionDigits: decimals });

function label(point: { day: string; hour?: number }, unit: Report['unit']) {
  if (unit === 'hour') return `ساعت ${number(point.hour!)}`;
  const d = toJalali(dayNumber(point.day));
  const month = `${MONTHS[d.month - 1]}`;
  if (unit === 'month') return `${month} ${d.year.toLocaleString('fa-IR', { useGrouping: false })}`;
  if (unit === 'year') return d.year.toLocaleString('fa-IR', { useGrouping: false });
  const day = `${number(d.day)} ${month}`;
  return unit === 'week' ? `هفتهٔ ${day}` : day;
}

function Change({ now, before, lowerIsBetter }: { now: number; before: number; lowerIsBetter?: boolean }) {
  if (!before) return <span className="muted change">—</span>;
  const change = ((now - before) / Math.abs(before)) * 100;
  const good = lowerIsBetter ? change < 0 : change > 0;
  return (
    <span className={`change ${Math.abs(change) < 0.05 ? 'muted' : good ? 'up' : 'down'}`}>
      {change > 0 ? '▲' : change < 0 ? '▼' : ''} {Math.abs(change).toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪
    </span>
  );
}

function ReportView({ workspace, store }: { workspace: Workspace; store: Store }) {
  const [preset, setPreset] = useState<Preset>('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [compare, setCompare] = useState<'previous' | 'year'>('previous');
  const [unit, setUnit] = useState<keyof typeof UNITS>('');
  const [currency, setCurrency] = useState('');
  const [metric, setMetric] = useState<Key>('netSales');
  const ready = preset !== 'custom' || (!!from && !!to && from <= to);

  const load = useCallback(async () => {
    if (!ready) return undefined;
    const query = new URLSearchParams({ preset, compare });
    if (preset === 'custom') { query.set('from', from); query.set('to', to); }
    if (unit) query.set('unit', unit);
    if (currency) query.set('currency', currency);
    return api<Report>(`workspaces/${workspace.id}/stores/${store.id}/report?${query}`);
  }, [workspace.id, store.id, ready, preset, from, to, compare, unit, currency]);
  const { data, error, reload } = useLoad(load);
  // New orders should show up within a minute.
  useEffect(() => {
    const timer = setInterval(() => void reload(), 30_000);
    return () => clearInterval(timer);
  }, [reload]);

  const money = data ? currencyName(data.shownCurrency) : '';
  // Toman and Rial are not written with fractions.
  const amount = (v: number) => number(v, data?.currency === 'IR' ? 0 : 2);
  const show = (key: Key, v: number) => (COUNTS.includes(key) ? number(v) : `${amount(v)} ${money}`);
  const card = ([key, title]: [Key, string], main: boolean) => (
    <button type="button" key={key} className={main ? 'kpi main' : 'kpi'} aria-pressed={metric === key} onClick={() => setMetric(key)}>
      <span className="muted">{title}</span>
      <b>{amount(data!.totals[key])}{!COUNTS.includes(key) && <small> {money}</small>}</b>
      <Change now={data!.totals[key]} before={data!.previousTotals[key]} lowerIsBetter={key === 'refunds' || key === 'discount'} />
      <span className="muted before">قبلی: {amount(data!.previousTotals[key])}</span>
    </button>
  );
  const range = (r: { from: string; to: string }) => (r.from === r.to ? jalaliText(r.from) : `${jalaliText(r.from)} تا ${jalaliText(r.to)}`);

  return (
    <>
      <div className="pills" role="group" aria-label="بازهٔ زمانی">
        {(Object.keys(PRESETS) as Preset[]).map((p) => (
          <button type="button" key={p} aria-pressed={preset === p} onClick={() => { setPreset(p); setUnit(''); }}>{PRESETS[p]}</button>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="controls">
          <DatePicker label="از" value={from} onChange={(v) => { setFrom(v); setUnit(''); }} />
          <DatePicker label="تا" value={to} onChange={(v) => { setTo(v); setUnit(''); }} />
          {from && to && from > to && <span className="error">تاریخ شروع بعد از تاریخ پایان است.</span>}
        </div>
      )}
      <div className="controls">
        <div className="pills" role="group" aria-label="مقایسه با">
          <button type="button" aria-pressed={compare === 'previous'} onClick={() => setCompare('previous')}>دورهٔ قبل</button>
          <button type="button" aria-pressed={compare === 'year'} onClick={() => setCompare('year')}>سال قبل</button>
        </div>
        {data && data.currencies.length > 1 && (
          <select aria-label="ارز" value={data.currency} onChange={(e) => setCurrency(e.target.value)}>
            {data.currencies.map((c) => <option key={c} value={c}>{c === 'IR' ? 'سفارش‌های تومان/ریال' : `سفارش‌های ${c}`}</option>)}
          </select>
        )}
      </div>
      <Status error={error} loading={ready && !data} />
      {!ready && <p className="muted">تاریخ شروع و پایان را انتخاب کنید.</p>}
      {ready && data && (
        <>
          <p className="muted">{range(data.period)} · مقایسه با {range(data.comparedPeriod)}</p>
          <div className="kpis main">{MAIN.map((m) => card(m, true))}</div>
          <div className="kpis">{MORE.map((m) => card(m, false))}</div>
          <div className="card">
            <div className="row">
              <h2>روند {[...MAIN, ...MORE].find(([k]) => k === metric)![1]}</h2>
              {data.period.from !== data.period.to && (
                <select className="narrow" aria-label="واحد زمان" value={unit} onChange={(e) => setUnit(e.target.value as keyof typeof UNITS)}>
                  {Object.entries(UNITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              )}
            </div>
            <Chart format={(v) => show(metric, v)} points={data.series.map((p, i) => {
              const before = data.previousSeries[i];
              return {
                label: label(p, data.unit), value: p[metric],
                previous: before?.[metric], previousLabel: before && label(before, data.unit),
              };
            })} />
          </div>
        </>
      )}
    </>
  );
}

export function Dashboard({ workspace }: { workspace: Workspace }) {
  const load = useCallback(() => api<Store[]>(`workspaces/${workspace.id}/stores`), [workspace.id]);
  const { data, error } = useLoad(load);
  const [selected, setSelected] = useState('');
  const store = data?.find((s) => s.id === selected) ?? data?.[0];
  return (
    <>
      <div className="row">
        <h1>داشبورد</h1>
        {data && data.length > 1 && (
          <select className="narrow" aria-label="فروشگاه" value={store!.id} onChange={(e) => setSelected(e.target.value)}>
            {data.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </div>
      <Status error={error} loading={!data} />
      {data?.length === 0 && (
        <div className="card empty">
          <p className="muted">هنوز فروشگاهی در دسترس نیست.</p>
          <Link to="/stores">فروشگاه‌ها</Link>
        </div>
      )}
      {store && <ReportView key={store.id} workspace={workspace} store={store} />}
    </>
  );
}
