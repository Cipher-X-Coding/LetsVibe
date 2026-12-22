import { useCallback, useState, type ReactNode } from 'react';
import { MONTHS, dayNumber, toJalali } from '../../../api/src/reports/jalali';
import { api, currencyName, type Report, type Metrics, type Workspace } from '../api';
import { Chart } from '../Chart';
import { ExportBar } from '../Export';
import { amountIn, Change, number, PeriodControls, range, StorePage, useLive, usePeriod } from '../Filters';
import { Status } from '../ui';

const UNITS = { '': 'خودکار', day: 'روزانه', week: 'هفتگی', month: 'ماهانه', year: 'سالانه' };

type Key = keyof Metrics;
const MAIN: [Key, string][] = [['netSales', 'فروش خالص کالا'], ['total', 'کل مبلغ دریافتی'], ['orders', 'تعداد سفارش'], ['averageOrder', 'میانگین سبد']];
const MORE: [Key, string][] = [['items', 'تعداد اقلام'], ['discount', 'تخفیف'], ['refunds', 'مرجوعی'], ['tax', 'مالیات'], ['shipping', 'هزینهٔ ارسال']];
const COUNTS: Key[] = ['orders', 'items'];


function label(point: { day: string; hour?: number }, unit: Report['unit']) {
  if (unit === 'hour') return `ساعت ${number(point.hour!)}`;
  const d = toJalali(dayNumber(point.day));
  const month = `${MONTHS[d.month - 1]}`;
  if (unit === 'month') return `${month} ${d.year.toLocaleString('fa-IR', { useGrouping: false })}`;
  if (unit === 'year') return d.year.toLocaleString('fa-IR', { useGrouping: false });
  const day = `${number(d.day)} ${month}`;
  return unit === 'week' ? `هفتهٔ ${day}` : day;
}

/** Each store's part of the combined numbers: by product sales, or by orders when amounts are hidden. */
export function Stores({ data, hide }: { data: Report; hide: boolean }) {
  const amount = amountIn(data.currency);
  const key = hide ? 'orders' : 'netSales';
  const whole = data.stores.reduce((sum, s) => sum + s.totals[key], 0);
  return (
    <div className="card scroll">
      <h2>سهم فروشگاه‌ها</h2>
      <table>
        <thead><tr><th>فروشگاه</th>{!hide && <th>فروش خالص ({currencyName(data.shownCurrency)})</th>}<th>سفارش</th><th>سهم</th><th>تغییر</th></tr></thead>
        <tbody>
          {[...data.stores].sort((a, b) => b.totals[key] - a.totals[key]).map((s) => (
            <tr key={s.id}>
              <th scope="row">{s.name}</th>
              {!hide && <td>{amount(s.totals.netSales)}</td>}
              <td>{number(s.totals.orders)}</td>
              <td>{whole > 0 ? `${number((s.totals[key] / whole) * 100, 1)}٪` : '—'}</td>
              <td><Change now={s.totals[key]} before={s.previousTotals[key]} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The indicator cards and the trend of the chosen one. */
export function Indicators({ data, hide, controls }: { data: Report; hide: boolean; controls?: ReactNode }) {
  const [chosen, setMetric] = useState<Key>('netSales');
  const visible = ([key]: [Key, string]) => !hide || COUNTS.includes(key);
  const main = MAIN.filter(visible);
  const more = MORE.filter(visible);
  const metric = hide && !COUNTS.includes(chosen) ? 'orders' : chosen;
  const money = currencyName(data.shownCurrency);
  const amount = amountIn(data.currency);
  const show = (key: Key, v: number) => (COUNTS.includes(key) ? number(v) : `${amount(v)} ${money}`);
  const card = ([key, title]: [Key, string], big: boolean) => (
    <button type="button" key={key} className={big ? 'kpi main' : 'kpi'} aria-pressed={metric === key} onClick={() => setMetric(key)}>
      <span className="muted">{title}</span>
      <b>{amount(data.totals[key])}{!COUNTS.includes(key) && <small> {money}</small>}</b>
      <Change now={data.totals[key]} before={data.previousTotals[key]} lowerIsBetter={key === 'refunds' || key === 'discount'} />
      <span className="muted before">قبلی: {amount(data.previousTotals[key])}</span>
    </button>
  );

  return (
    <>
      <p className="muted">{range(data.period)} · مقایسه با {range(data.comparedPeriod)}</p>
      <div className="kpis main">{main.map((m) => card(m, true))}</div>
      {more.length > 0 && <div className="kpis">{more.map((m) => card(m, false))}</div>}
      <div className="card">
        <div className="row">
          <h2>روند {[...MAIN, ...MORE].find(([k]) => k === metric)![1]}</h2>
          {controls}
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
  );
}

function ReportView({ workspace, path, all }: { workspace: Workspace; path: string; all: boolean }) {
  const period = usePeriod();
  const [unit, setUnit] = useState<keyof typeof UNITS>('');
  const { ready, query, preset, from, to } = period;
  // A unit chosen for one period rarely fits another.
  const [unitFor, setUnitFor] = useState('');
  const chosenUnit = unitFor === `${preset}${from}${to}` ? unit : '';

  const load = useCallback(async () => {
    if (!ready) return undefined;
    return api<Report>(`${path}/report?${query}${chosenUnit ? `&unit=${chosenUnit}` : ''}`);
  }, [path, ready, query, chosenUnit]);
  const { data, error } = useLive(load);

  return (
    <>
      <PeriodControls period={period} data={data} />
      <Status error={error} loading={ready && !data} />
      {ready && data && (
        <>
          <ExportBar workspace={workspace} path={path} query={`${query}${chosenUnit ? `&unit=${chosenUnit}` : ''}`} files />
          <Indicators data={data} hide={workspace.hideAmounts} controls={data.period.from !== data.period.to && (
            <select className="narrow no-print" aria-label="واحد زمان" value={chosenUnit} onChange={(e) => {
              setUnit(e.target.value as keyof typeof UNITS);
              setUnitFor(`${preset}${from}${to}`);
            }}>
              {Object.entries(UNITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          )} />
          {all && <Stores data={data} hide={workspace.hideAmounts} />}
        </>
      )}
    </>
  );
}

export function Dashboard({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="داشبورد">{(path, all) => <ReportView workspace={workspace} path={path} all={all} />}</StorePage>;
}
