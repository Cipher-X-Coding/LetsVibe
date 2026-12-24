import { Link } from 'react-router';
import { useCallback, useState, type ReactNode } from 'react';
import { MONTHS, dayNumber, toJalali } from '../../../api/src/reports/jalali';
import { api, type Alerts, currencyName, type Report, type Metrics, type Store, type Workspace } from '../api';
import { Chart, Spark, whole } from '../Chart';
import { ExportBar } from '../Export';
import { ChannelPick, channelQuery } from '../channels';
import { amountIn, brief, Change, Figure, number, PeriodControls, range, StorePage, useLive, usePeriod } from '../Filters';
import { Icon } from '../icons';
import { Counting, Select, Status } from '../ui';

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

/** The column's own name: the day number, with the month where a new one starts. */
function short(point: { day: string; hour?: number }, unit: Report['unit']) {
  if (unit === 'hour') return number(point.hour!);
  const d = toJalali(dayNumber(point.day));
  if (unit === 'year') return d.year.toLocaleString('fa-IR', { useGrouping: false });
  return unit === 'month' || d.day === 1 ? MONTHS[d.month - 1]! : number(d.day);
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

/** Hourly stock is sent even when nothing sells, so this long without a word means something is wrong. */
const SILENT = 6 * 3_600_000;

function ago(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'همین حالا';
  if (minutes < 60) return `${number(minutes)} دقیقه پیش`;
  if (minutes < 48 * 60) return `${number(Math.floor(minutes / 60))} ساعت پیش`;
  return `${number(Math.floor(minutes / 1440))} روز پیش`;
}

/** How old the figures are: when the site was last heard from. Of several stores, the one heard from longest ago. */
function Freshness({ workspace, path }: { workspace: Workspace; path: string }) {
  const load = useCallback(() => api<Store[]>(`workspaces/${workspace.id}/stores`), [workspace.id]);
  const { data } = useLive(load);
  if (!data) return null;
  const id = path.split('/').pop();
  const all = id === 'all';
  const states = data.filter((s) => all || s.id === id).map((store) => {
    const times = [store.lastSyncAt, store.stockAt].flatMap((t) => (t ? [Date.parse(t)] : []));
    const age = times.length ? Math.max(0, Date.now() - Math.max(...times)) : Infinity;
    // Only plugins that send stock are heard from when nothing is sold.
    const bad = !store.connected || (!!store.stockAt && age > SILENT);
    return { store, age, bad };
  });
  const worst = states.sort((a, b) => Number(b.bad) - Number(a.bad) || b.age - a.age)[0];
  if (!worst) return null;
  const pending = states.reduce((n, s) => n + s.store.pending, 0);
  return (
    <p className={`freshness no-print ${worst.bad ? 'stale' : ''}`}>
      <i aria-hidden="true" />
      {all && worst.bad && `${worst.store.name}: `}
      {!worst.store.connected && 'اتصال قطع است · '}
      {worst.age === Infinity ? 'هنوز داده‌ای از سایت نرسیده' : `آخرین دریافت از سایت: ${ago(worst.age)}`}
      {pending > 0 && ` · ${number(pending)} سفارش در راه`}
    </p>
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
  const lower = (key: Key) => key === 'refunds' || key === 'discount';
  const value = (key: Key) => (
    <><Counting value={data.totals[key]} format={COUNTS.includes(key) ? number : (v) => brief(v, data.currency)} />{!COUNTS.includes(key) && <small> {money}</small>}</>
  );

  return (
    <>
      <p className="muted period">{range(data.period)}<span> در برابر {range(data.comparedPeriod)}</span></p>
      <div className="card trend">
        <div className="metrics" role="group" aria-label="شاخص نمودار">
          {main.map(([key, title]) => (
            <button type="button" key={key} className="kpi" aria-pressed={metric === key} onClick={() => setMetric(key)}>
              <span className="muted">{title}</span>
              <b data-copy={hide && !COUNTS.includes(key) ? undefined : data.totals[key]}>{value(key)}</b>
              {/* The chosen card also says its figure to the last digit. */}
              {metric === key && !COUNTS.includes(key) && brief(data.totals[key], data.currency) !== amount(data.totals[key]) && (
                <span className="muted exact">دقیق: {amount(data.totals[key])}</span>
              )}
              <span className="versus">
                <Change now={data.totals[key]} before={data.previousTotals[key]} lowerIsBetter={lower(key)} />
                <span className="muted">قبلی {COUNTS.includes(key) ? number(data.previousTotals[key]) : brief(data.previousTotals[key], data.currency)}</span>
              </span>
              <Spark values={(data.unit === 'day' ? whole(data.series, data.period.to) : data.series).map((p) => p[key])} />
            </button>
          ))}
        </div>
      </div>
      {/* On a wide screen the parts stand beside the chart. */}
      <div className="board">
        {data.paymentGroups && data.paymentGroups.length > 0 && (
          <div className="card groups">
            <h2>{hide ? 'سفارش‌ها' : 'کل مبلغ دریافتی'} به تفکیک دستهٔ درگاه</h2>
            <ul>
              {data.paymentGroups.map((g) => (
                <li key={g.key}>
                  <span className="muted">{g.name}</span>
                  <b>{hide ? <Counting value={g.quantity} format={number} /> : <><Figure value={g.amount!} currency={data.currency} /> <small>{money}</small></>}</b>
                  <span className="versus">
                    <Change now={hide ? g.quantity : g.amount!} before={hide ? g.previousQuantity : g.previousAmount!} />
                    <span className="muted">
                      {!hide && `${number(g.share!, 1)}٪ از کل · ${number(g.quantity)} سفارش · `}{number(g.items)} کالا
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="card plotted">
          <div className="row">
            <h2>روند {[...MAIN, ...MORE].find(([k]) => k === metric)![1]}</h2>
            {controls}
          </div>
          <Chart money={!COUNTS.includes(metric)} format={(v) => show(metric, v)} points={data.series.map((p, i) => {
            const before = data.previousSeries[i];
            return {
              label: label(p, data.unit), short: short(p, data.unit), value: p[metric],
              previous: before?.[metric], previousLabel: before && label(before, data.unit),
            };
          })} />
        </div>
        {more.length > 0 && (
          <div className="card details">
            <h2>جزئیات فروش</h2>
            <div className="list" role="group" aria-label="جزئیات فروش">
              {more.map(([key, title]) => (
                <button type="button" key={key} className="line" aria-pressed={metric === key} onClick={() => setMetric(key)}>
                  <span>{title}</span>
                  <b data-copy={data.totals[key]}>{value(key)}</b>
                  <Change now={data.totals[key]} before={data.previousTotals[key]} lowerIsBetter={lower(key)} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

interface Target { month: null | { name: string; passed: number; length: number; percent: number; currency: string; target?: number; achieved?: number } }

/** This month's sales against the owner's hope, with whether today's pace would get there. */
function Hope({ path }: { path: string }) {
  const load = useCallback(() => api<Target>(`${path}/target`), [path]);
  const { data } = useLive(load);
  const m = data?.month;
  if (!m) return null;
  const due = (m.passed / m.length) * 100;
  const left = m.length - m.passed;
  const money = currencyName(m.currency);
  return (
    <section className="card hope no-print">
      <div className="row"><h2>هدف فروش {m.name}</h2><b>{number(m.percent, 1)}٪</b></div>
      <div className="meter" role="progressbar" aria-valuenow={Math.min(100, m.percent)} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: `${Math.min(100, m.percent)}%` }} />
        {/* Where an even pace would be today. */}
        <span style={{ insetInlineStart: `${due}%` }} />
      </div>
      <p className="muted">
        {m.target !== undefined && `${brief(m.achieved!, m.currency)} از ${brief(m.target, m.currency)} ${money} · `}
        {m.percent >= 100 ? 'به هدف رسیدید 🎉' : m.percent >= due ? 'جلوتر از برنامه' : 'عقب‌تر از برنامه'}
        {m.percent < 100 && m.target !== undefined && left > 0 && ` · برای رسیدن، روزی ${brief((m.target - m.achieved!) / left, m.currency)} ${money} لازم است`}
      </p>
    </section>
  );
}

/** What is unlike usual today, above the figures. */
function Warnings({ path, all }: { path: string; all: boolean }) {
  const load = useCallback(() => api<Alerts>(`${path}/alerts`), [path]);
  const { data } = useLive(load);
  if (!data) return null;
  if (!data.alerts.length) return <p className="muted no-print">امروز هشداری نیست.</p>;
  return (
    <section className="card alerts no-print" aria-label="هشدارها">
      <ul>
        {data.alerts.map((a) => (
          <li key={a.key} className={a.level}>
            <details>
              <summary><b>{a.title}{all && <span className="muted"> · {a.storeName}</span>}</b><Icon name="chevron" size={14} /></summary>
              <p className="muted">{a.detail} <Link to={a.to}>دیدن</Link></p>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReportView({ workspace, path, all }: { workspace: Workspace; path: string; all: boolean }) {
  const period = usePeriod();
  const [unit, setUnit] = useState<keyof typeof UNITS>('');
  const { ready, query, preset, from, to } = period;
  // A unit chosen for one period rarely fits another.
  const [unitFor, setUnitFor] = useState('');
  // The gateway group everything is narrowed to: '*' is the whole business, '' what is in no group.
  const [channel, setChannel] = useState('*');
  const chosenUnit = unitFor === `${preset}${from}${to}` ? unit : '';

  const load = useCallback(async () => {
    if (!ready) return undefined;
    return api<Report>(`${path}/report?${query}${channelQuery(channel)}${chosenUnit ? `&unit=${chosenUnit}` : ''}`);
  }, [path, ready, query, channel, chosenUnit]);
  const { data, error } = useLive(load);
  // Kept while the next figures load, so the choice does not leave the page and come back.
  const [channels, setChannels] = useState<string[]>([]);
  if (data?.channels && data.channels.join('\n') !== channels.join('\n')) setChannels(data.channels);

  return (
    <>
      <Freshness workspace={workspace} path={path} />
      <Warnings path={path} all={all} />
      {channel === '*' && <Hope path={path} />}
      {channels.length > 0 && <ChannelPick channels={channels.map((name) => ({ id: name, name }))} value={channel} onChange={setChannel} />}
      {channel !== '*' && <p className="muted period">همهٔ ارقام و نمودار این صفحه فقط برای سفارش‌های همین دسته است؛ هشدارها برای کل کسب‌وکارند.</p>}
      <PeriodControls period={period} data={data} actions={ready && data && (
        <ExportBar workspace={workspace} path={path} query={`${query}${channelQuery(channel)}${chosenUnit ? `&unit=${chosenUnit}` : ''}`} files />
      )} />
      <Status error={error} loading={ready && !data} shape="figures" />
      {ready && data && (
        <>
          <Indicators data={data} hide={workspace.hideAmounts} controls={data.period.from !== data.period.to && (
            <Select label="واحد زمان" className="no-print" value={chosenUnit} options={Object.entries(UNITS) as [keyof typeof UNITS | '', string][]} onChange={(v) => {
              setUnit(v);
              setUnitFor(`${preset}${from}${to}`);
            }} />
          )} />
          {all && <Stores data={data} hide={workspace.hideAmounts} />}
        </>
      )}
    </>
  );
}

export function Dashboard({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="داشبورد" shape="figures">{(path, all) => <ReportView workspace={workspace} path={path} all={all} />}</StorePage>;
}
