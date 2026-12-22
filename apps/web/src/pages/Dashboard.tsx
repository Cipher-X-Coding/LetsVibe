import { useCallback, useState } from 'react';
import { MONTHS, dayNumber, toJalali } from '../../../api/src/reports/jalali';
import { api, currencyName, type Report, type Metrics, type Workspace } from '../api';
import { Chart } from '../Chart';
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

/** Each store's part of the combined numbers. */
function Stores({ data, amount, money }: { data: Report; amount: (v: number) => string; money: string }) {
  const whole = data.stores.reduce((sum, s) => sum + s.totals.netSales, 0);
  return (
    <div className="card scroll">
      <h2>سهم فروشگاه‌ها</h2>
      <table>
        <thead><tr><th>فروشگاه</th><th>فروش خالص ({money})</th><th>سفارش</th><th>سهم</th><th>تغییر</th></tr></thead>
        <tbody>
          {[...data.stores].sort((a, b) => b.totals.netSales - a.totals.netSales).map((s) => (
            <tr key={s.id}>
              <th scope="row">{s.name}</th>
              <td>{amount(s.totals.netSales)}</td>
              <td>{number(s.totals.orders)}</td>
              <td>{whole > 0 ? `${number((s.totals.netSales / whole) * 100, 1)}٪` : '—'}</td>
              <td><Change now={s.totals.netSales} before={s.previousTotals.netSales} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReportView({ path, all }: { path: string; all: boolean }) {
  const period = usePeriod();
  const [unit, setUnit] = useState<keyof typeof UNITS>('');
  const [metric, setMetric] = useState<Key>('netSales');
  const { ready, query, preset, from, to } = period;
  // A unit chosen for one period rarely fits another.
  const [unitFor, setUnitFor] = useState('');
  const chosenUnit = unitFor === `${preset}${from}${to}` ? unit : '';

  const load = useCallback(async () => {
    if (!ready) return undefined;
    return api<Report>(`${path}/report?${query}${chosenUnit ? `&unit=${chosenUnit}` : ''}`);
  }, [path, ready, query, chosenUnit]);
  const { data, error } = useLive(load);

  const money = data ? currencyName(data.shownCurrency) : '';
  const amount = amountIn(data?.currency);
  const show = (key: Key, v: number) => (COUNTS.includes(key) ? number(v) : `${amount(v)} ${money}`);
  const card = ([key, title]: [Key, string], main: boolean) => (
    <button type="button" key={key} className={main ? 'kpi main' : 'kpi'} aria-pressed={metric === key} onClick={() => setMetric(key)}>
      <span className="muted">{title}</span>
      <b>{amount(data!.totals[key])}{!COUNTS.includes(key) && <small> {money}</small>}</b>
      <Change now={data!.totals[key]} before={data!.previousTotals[key]} lowerIsBetter={key === 'refunds' || key === 'discount'} />
      <span className="muted before">قبلی: {amount(data!.previousTotals[key])}</span>
    </button>
  );

  return (
    <>
      <PeriodControls period={period} data={data} />
      <Status error={error} loading={ready && !data} />
      {ready && data && (
        <>
          <p className="muted">{range(data.period)} · مقایسه با {range(data.comparedPeriod)}</p>
          <div className="kpis main">{MAIN.map((m) => card(m, true))}</div>
          <div className="kpis">{MORE.map((m) => card(m, false))}</div>
          <div className="card">
            <div className="row">
              <h2>روند {[...MAIN, ...MORE].find(([k]) => k === metric)![1]}</h2>
              {data.period.from !== data.period.to && (
                <select className="narrow" aria-label="واحد زمان" value={chosenUnit} onChange={(e) => { setUnit(e.target.value as keyof typeof UNITS); setUnitFor(`${preset}${from}${to}`); }}>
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
          {all && <Stores data={data} amount={amount} money={money} />}
        </>
      )}
    </>
  );
}

export function Dashboard({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="داشبورد">{(path, all) => <ReportView path={path} all={all} />}</StorePage>;
}
