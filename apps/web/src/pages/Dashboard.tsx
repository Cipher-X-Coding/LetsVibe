import { Link } from 'react-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { MONTHS, dayNumber, toJalali } from '../../../api/src/reports/jalali';
import { api, type Alerts, currencyName, type NextAction, type Report, type Metrics, type Store, type Workspace } from '../api';
import { chime, confetti, saleSound, setSaleSound } from '../celebrate';
import { Chart, Spark, whole } from '../Chart';
import { ChartDetails } from '../ChartDetails';
import { CategoryShares } from '../CategoryShares';
import { ExportBar } from '../Export';
import { ChannelPick, channelQuery } from '../channels';
import { amountIn, brief, Change, Figure, number, PeriodControls, range, StorePage, useLive, usePeriod } from '../Filters';
import { Icon } from '../icons';
import { Counting, Select, Status, useLoad } from '../ui';
import { useDeepLink } from '../DeepLink';
import { DashboardChanges } from './DashboardChanges';
import { DEFAULT_DASHBOARD_WIDGETS, type DashboardWidget } from '../../../api/src/reports/dashboard-preferences';
import { chartLabel, chartShort } from '../report-label';

const UNITS = { '': 'خودکار', day: 'روزانه', week: 'هفتگی', month: 'ماهانه', year: 'سالانه' };

type Key = keyof Metrics;
const MAIN: [Key, string][] = [['netSales', 'فروش خالص کالا'], ['total', 'کل مبلغ دریافتی'], ['orders', 'تعداد سفارش'], ['averageOrder', 'میانگین سبد']];
const MORE: [Key, string][] = [['items', 'تعداد اقلام'], ['discount', 'تخفیف'], ['refunds', 'مرجوعی'], ['tax', 'مالیات'], ['shipping', 'هزینهٔ ارسال']];
const COUNTS: Key[] = ['orders', 'items'];
// Bucket items are purchased lines, not a breakdown of every metric (for
// example, a refund or shipping chart has different underlying entries).
const DETAIL_METRICS: Key[] = ['netSales', 'orders', 'items'];
const METRIC_KEYS: Key[] = [...MAIN, ...MORE].map(([key]) => key);
const ALL_METRICS: [Key, string][] = [...MAIN, ...MORE];
const REPORT_WIDGETS: DashboardWidget[] = [...METRIC_KEYS, 'chart', 'paymentGroups', 'memberShares', 'changes', 'stores'];

/** Keep the chart and the change explanation on a metric this viewer may see. */
export function dashboardMetric(
  widgets: readonly DashboardWidget[], hide: boolean, chosen: Key,
): Key {
  const available = ALL_METRICS.filter(([key]) => widgets.includes(key) && (!hide || COUNTS.includes(key)));
  if (available.some(([key]) => key === chosen)) return chosen;
  // A standalone chart or change card still needs a metric. Never fall back to
  // an amount for someone whose workspace hides amounts.
  return available[0]?.[0] ?? (hide ? 'orders' : 'netSales');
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

interface Gain { id: number; orders: number; amount: number }

/** Which question each answer was for, so a change of filter is not taken for a sale. */
const asked = new WeakMap<Report, string>();

/** What arrived while the page was open: more orders than the last answer to the same question had. */
function useNewSales(data: Report | undefined) {
  const [gain, setGain] = useState<Gain>();
  const last = useRef<{ key: string; orders: number; amount: number }>(undefined);
  useEffect(() => {
    if (!data) return;
    const now = { key: asked.get(data)!, orders: data.totals.orders, amount: data.totals.netSales };
    const before = last.current;
    last.current = now;
    if (!before || before.key !== now.key) { setGain(undefined); return; }
    // Only a period that runs up to today can receive new ones.
    if (data.period.to < new Date().toLocaleDateString('en-CA') || now.orders <= before.orders) return;
    setGain({ id: Date.now(), orders: now.orders - before.orders, amount: now.amount - before.amount });
    chime();
  }, [data]);
  useEffect(() => {
    if (!gain) return;
    const timer = setTimeout(() => setGain(undefined), 4000);
    return () => clearTimeout(timer);
  }, [gain]);
  return gain;
}

function SoundSwitch() {
  const [on, setOn] = useState(saleSound);
  return (
    <button type="button" className="link sound no-print" aria-pressed={on} onClick={() => { setSaleSound(!on); setOn(!on); }}>
      صدای سفارش تازه: {on ? 'روشن' : 'خاموش'}
    </button>
  );
}

/** When the dashboard has been seen once, it arrives quicker the next time. */
function useSeen() {
  useEffect(() => {
    const since = performance.now();
    return () => { if (performance.now() - since > 600) document.documentElement.classList.add('seen-dash'); };
  }, []);
}

/** The indicator cards and the trend of the chosen one. */
export function Indicators({ data, hide, controls, gain, metric: selected, onMetricChange, widgets = DEFAULT_DASHBOARD_WIDGETS, details }: {
  data: Report; hide: boolean; controls?: ReactNode; gain?: Gain; metric?: Key; onMetricChange?: (key: Key) => void;
  widgets?: readonly DashboardWidget[]; details?: (index: number) => ReactNode;
}) {
  const [local, setLocal] = useState<Key>('netSales');
  const chosen = selected ?? local;
  const setMetric = (key: Key) => { setLocal(key); onMetricChange?.(key); };
  const allowed = ([key]: [Key, string]) => !hide || COUNTS.includes(key);
  const visible = (entry: [Key, string]) => allowed(entry) && widgets.includes(entry[0]);
  const main = MAIN.filter(visible);
  const more = MORE.filter(visible);
  const metric = dashboardMetric(widgets, hide, chosen);
  const showChart = widgets.includes('chart');
  const paymentGroups = widgets.includes('paymentGroups') ? data.paymentGroups ?? [] : [];
  const hasGroups = paymentGroups.length > 0;
  const showDetails = more.length > 0;
  if (!main.length && !showChart && !hasGroups && !showDetails) return null;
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
      {main.length > 0 && (
      <div className="card trend staged">
        <div className="metrics" role="group" aria-label="شاخص نمودار">
          {main.map(([key, title]) => (
            <button type="button" key={key} className="kpi" aria-pressed={metric === key} onClick={() => setMetric(key)}>
              <span className="muted">{title}</span>
              <b data-copy={hide && !COUNTS.includes(key) ? undefined : data.totals[key]}>{value(key)}</b>
              {gain && key === 'netSales' && (
                <span className="gain no-print" key={gain.id} role="status">
                  {!hide && gain.amount > 0 ? `+${brief(gain.amount, data.currency)} ${money}` : `+${number(gain.orders)} سفارش`}
                </span>
              )}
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
      )}
      {/* On a wide screen the parts stand beside the chart. */}
      {(showChart || hasGroups || showDetails) && (
      <div className="board">
        {hasGroups && (
          <div className="card groups">
            <h2>{hide ? 'سفارش‌ها' : 'کل مبلغ دریافتی'} به تفکیک دستهٔ درگاه</h2>
            <ul>
              {paymentGroups.map((g) => (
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
        {showChart && (
        <div className="card plotted">
          <div className="row">
            <h2>روند {ALL_METRICS.find(([k]) => k === metric)?.[1] ?? 'شاخص'}</h2>
            {controls}
          </div>
          <Chart money={!COUNTS.includes(metric)} format={(v) => show(metric, v)} details={details} points={data.series.map((p, i) => {
            const before = data.previousSeries[i];
            return {
              label: chartLabel(p, data.unit), short: chartShort(p, data.unit), value: p[metric],
              previous: before?.[metric], previousLabel: before && chartLabel(before, data.unit),
            };
          })} />
        </div>
        )}
        {showDetails && (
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
      )}
    </>
  );
}

interface Goal {
  key: string; name: string; metric: 'amount' | 'quantity'; percent: number;
  currency?: string; target?: number; achieved?: number; stores?: string[];
}
interface Target {
  month: null | {
    name: string; passed: number; length: number; percent?: number; currency?: string;
    target?: number; achieved?: number; goals?: Goal[];
  };
}

/** This month's money and piece goals, with whether today's pace would get there. */
function Hope({ path }: { path: string }) {
  const meter = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api<Target>(`${path}/target`), [path]);
  const { data } = useLive(load);
  const m = data?.month;
  // The first response from older servers had only one money goal.
  const goals: Goal[] = m?.goals?.length ? m.goals : m ? [{
    key: 'store:amount', name: 'فروش خالص کالا', metric: 'amount', percent: m.percent ?? 0,
    currency: m.currency, target: m.target, achieved: m.achieved,
  }] : [];
  const primary = goals.find((g) => g.key === 'store:amount') ?? goals[0];
  // Half way and arrival are each celebrated once a month on a device.
  const reached = !primary ? 0 : primary.percent >= 100 ? 100 : primary.percent >= 50 ? 50 : 0;
  const month = m?.name;
  const goalKey = primary?.key ?? '';
  const [shine, setShine] = useState(false);
  useEffect(() => {
    if (!reached) return;
    const key = `goal:${path}:${toJalali(dayNumber(new Date().toLocaleDateString('en-CA'))).year}:${month}${goalKey === 'store:amount' ? '' : `:${goalKey}`}`;
    // After the bar has filled.
    const timer = setTimeout(() => {
      try {
        if (Number(localStorage.getItem(key)) >= reached) return;
        localStorage.setItem(key, String(reached));
      } catch { return; /* without storage it would repeat on every visit */ }
      if (reached === 100 && meter.current) confetti(meter.current);
      else setShine(true);
    }, 900);
    return () => clearTimeout(timer);
  }, [path, month, reached, goalKey]);
  if (!m || !goals.length) return null;
  const due = (m.passed / m.length) * 100;
  const left = m.length - m.passed;
  return (
    <section className="card hope no-print">
      <div className="row"><h2>هدف‌های ماه {m.name}</h2></div>
      {goals.map((g) => {
        const money = g.currency ? currencyName(g.currency) : '';
        const hasFigures = g.target !== undefined && g.achieved !== undefined;
        const remaining = hasFigures && left > 0 ? (g.target! - g.achieved!) / left : 0;
        return (
          <div className="goal" key={g.key}>
            <div className="row">
              <h3>{g.name}{g.stores && g.stores.length > 1 && <span className="muted"> · {g.stores.join('، ')}</span>}</h3>
              <b>{number(g.percent, 1)}٪</b>
            </div>
            <div ref={g.key === primary?.key ? meter : undefined} className={g.key === primary?.key && shine ? 'meter shine' : 'meter'}
              role="progressbar" aria-label={g.name} aria-valuenow={Math.min(100, g.percent)} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${Math.min(100, g.percent)}%` }} />
              {/* Where an even pace would be today. */}
              <span style={{ insetInlineStart: `${due}%` }} />
            </div>
            <p className="muted">
              {hasFigures && (g.metric === 'amount'
                ? `${brief(g.achieved!, g.currency)} از ${brief(g.target!, g.currency)} ${money} · `
                : `${number(g.achieved!, 4)} از ${number(g.target!, 4)} عدد کالا · `)}
              {g.percent >= 100 ? 'به هدف رسیدید 🎉' : g.percent >= due ? 'جلوتر از برنامه' : 'عقب‌تر از برنامه'}
              {g.percent < 100 && hasFigures && remaining > 0 && (g.metric === 'amount'
                ? ` · برای رسیدن، روزی ${brief(remaining, g.currency)} ${money} لازم است`
                : ` · برای رسیدن، روزی ${number(remaining, 4)} عدد لازم است`)}
            </p>
          </div>
        );
      })}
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

/** One useful next step, grounded in the figures already loaded on this page. */
function NextActionCard({ data, workspace, changesEnabled }: {
  data: Report; workspace: Workspace; changesEnabled: boolean;
}) {
  const can = (section: 'breakdown' | 'lookup') => workspace.role === 'owner' || workspace.sections.includes(section);
  let action: NextAction;
  if (data.totals.orders < data.previousTotals.orders && changesEnabled) {
    action = { key: 'change', title: 'علت کاهش سفارش‌ها را بررسی کنید', detail: 'عامل‌های تغییر و سفارش‌های مربوط را ببینید.', to: '/?metric=orders&changes=1' };
  } else if (can('breakdown') && can('lookup')) {
    action = { key: 'customers', title: 'مشتریان رو به رفتن را بازبینی کنید', detail: 'امتیاز RFM و پیش‌نویس پیام را برای پیگیری دستی آماده کنید.', to: '/customers?tab=slipping' };
  } else if (can('breakdown')) {
    action = { key: 'stock', title: 'کالاهای راکد را بررسی کنید', detail: 'سناریوی تخفیف را فقط برای بازبینی و محاسبه حساب کنید.', to: '/stock?tab=idle' };
  } else if (can('lookup')) {
    action = { key: 'followups', title: 'سفارش‌های ناتمام را پیگیری کنید', detail: 'فهرست پیگیری را بدون ارسال خودکار پیام بازبینی کنید.', to: '/followups' };
  } else if (changesEnabled) {
    action = { key: 'change', title: 'تغییر شاخص را بازبینی کنید', detail: 'عامل‌های تغییر را در همین داشبورد ببینید.', to: '/?changes=1' };
  } else {
    action = { key: 'dashboard', title: 'داشبورد را بازبینی کنید', detail: 'شاخص‌ها و گزارش‌های همین صفحه را ببینید.', to: '/' };
  }
  return (
    <section className="card next-action" aria-label="قدم بعدی">
      <div className="row"><h2>قدم بعدی</h2><span className="muted">پیشنهاد بر اساس ارقام همین صفحه</span></div>
      <Link to={action.to}><b>{action.title}</b><span className="muted"> · {action.detail}</span></Link>
    </section>
  );
}

interface DashboardPreferencesResponse {
  preferences: Record<string, DashboardWidget[]>;
  combined: DashboardWidget[];
  /** The opening channel for each store; '*' means all gateways. */
  defaults?: Record<string, string>;
  combinedDefault?: string;
}

function ReportView({ workspace, path, all }: { workspace: Workspace; path: string; all: boolean }) {
  const period = usePeriod();
  const [unit, setUnit] = useState<keyof typeof UNITS>('');
  const { ready, query, preset, from, to } = period;
  // A unit chosen for one period rarely fits another.
  const [unitFor, setUnitFor] = useState('');
  // A manual choice belongs to this visit/store only. The saved opening choice
  // is used until the owner picks another channel here.
  const [choice, setChoice] = useState<{ path: string; value: string }>();
  const metricLink = useDeepLink<Key>('metric', 'netSales', METRIC_KEYS);
  const metric = workspace.hideAmounts && !COUNTS.includes(metricLink.value) ? 'orders' : metricLink.value;
  const changesOpen = metricLink.params.get('changes') === '1';
  const chosenUnit = unitFor === `${preset}${from}${to}` ? unit : '';
  const storeId = path.split('/').pop()!;
  const loadPreferences = useCallback(
    () => api<DashboardPreferencesResponse>(`workspaces/${workspace.id}/dashboard/preferences`),
    [workspace.id],
  );
  const { data: preferenceData, error: preferenceError } = useLoad(loadPreferences);
  const defaultChannel = preferenceData
    ? storeId === 'all' ? preferenceData.combinedDefault ?? '*' : preferenceData.defaults?.[storeId] ?? '*'
    : undefined;
  // '*' is the whole business and '' is the ungrouped gateways, as in ChannelPick.
  const channel = choice?.path === path ? choice.value : defaultChannel ?? '*';
  const setChannel = (value: string) => setChoice({ path, value });

  const load = useCallback(async () => {
    // Wait for the opening choice so the first report is already the intended
    // one, rather than flashing an unfiltered report and refetching it.
    if (!ready || !preferenceData) return undefined;
    const key = `${path}/report?${query}${channelQuery(channel)}${chosenUnit ? `&unit=${chosenUnit}` : ''}`;
    const found = await api<Report>(key);
    asked.set(found, key);
    return found;
  }, [path, ready, query, channel, chosenUnit, preferenceData]);
  const { data, error } = useLive(load);
  const widgets = preferenceData
    ? storeId === 'all' ? preferenceData.combined : preferenceData.preferences[storeId] ?? [...DEFAULT_DASHBOARD_WIDGETS]
    : null;
  const show = (key: DashboardWidget) => !!widgets?.includes(key);
  const reportVisible = !!widgets && REPORT_WIDGETS.some((key) => widgets.includes(key));
  const activeMetric = widgets ? dashboardMetric(widgets, workspace.hideAmounts, metric) : metric;
  const unitControl = data && data.period.from !== data.period.to ? (
    <Select label="واحد زمان" className="no-print" value={chosenUnit} options={Object.entries(UNITS) as [keyof typeof UNITS | '', string][]} onChange={(v) => {
      setUnit(v);
      setUnitFor(`${preset}${from}${to}`);
    }} />
  ) : null;
  const gain = useNewSales(data);
  useSeen();
  // Kept while the next figures load, so the choice does not leave the page and come back.
  const [channels, setChannels] = useState<string[]>([]);
  if (data?.channels && data.channels.join('\n') !== channels.join('\n')) setChannels(data.channels);
  const displayParams = new URLSearchParams({ store: all ? 'all' : storeId, metric: activeMetric });
  const reportParams = new URLSearchParams(query);
  for (const key of ['preset', 'from', 'to', 'compare', 'currency']) {
    const value = reportParams.get(key);
    if (value) displayParams.set(key, value);
  }
  if (chosenUnit) displayParams.set('unit', chosenUnit);
  if (channel !== '*') displayParams.set('channel', channel);
  const openDisplay = () => {
    // Keep the click's user activation while the SPA navigates to the display.
    // Browsers without the API simply get the standalone full-viewport page.
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      try {
        const request = document.documentElement.requestFullscreen();
        if (request) void request.catch(() => {});
      } catch {
        // The standalone display is still usable when fullscreen is unavailable.
      }
    }
  };
  const tvLink = data && widgets?.includes('chart') ? (
    <Link className="ghost tv-launch no-print" to={`/display?${displayParams}`} onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      openDisplay();
    }} title="نمایش روند و سفارش‌های زنده در تمام‌صفحه"><Icon name="tv" /><span>نمایش تی‌وی</span></Link>
  ) : null;

  return (
    <>
      <div className="pulse-line">
        {show('freshness') && <Freshness workspace={workspace} path={path} />}
        <SoundSwitch />
      </div>
      {show('warnings') && <Warnings path={path} all={all} />}
      {channel === '*' && show('goals') && <Hope path={path} />}
      {channels.length > 0 && <ChannelPick channels={channels.map((name) => ({ id: name, name }))} value={channel} onChange={setChannel} />}
      {channel !== '*' && (show('warnings') || reportVisible) && <p className="muted period">همهٔ ارقام و نمودار این صفحه فقط برای سفارش‌های همین دسته است؛ هشدارها برای کل کسب‌وکارند.</p>}
      <PeriodControls period={period} data={data} actions={ready && data && (
        <>
          {(!widgets || !show('chart')) && unitControl}
          <ExportBar workspace={workspace} path={path} query={`${query}${channelQuery(channel)}${chosenUnit ? `&unit=${chosenUnit}` : ''}`} files />
        </>
      )} />
      <Status error={error || preferenceError} loading={ready && (!data || !preferenceData)} shape="figures" />
      {ready && data && widgets && (
        <>
          {show('nextAction') && <NextActionCard data={data} workspace={workspace} changesEnabled={show('changes')} />}
          <Indicators data={data} gain={gain} hide={workspace.hideAmounts} metric={activeMetric} onMetricChange={metricLink.set} widgets={widgets} controls={<>{unitControl}{tvLink}</>}
            details={DETAIL_METRICS.includes(activeMetric) ? (index) => <ChartDetails key={`${index}:${data.unit}`} index={index}
              path={`${path}/report/orders?${query}${channelQuery(channel)}&unit=${data.unit}`} unit={data.unit} /> : undefined} />
          {show('memberShares') && <CategoryShares rows={data.memberShares ?? []} />}
          {show('changes') && <DashboardChanges key={`${activeMetric}:${query}:${channel}:${changesOpen}`} path={path} query={query} channel={channel} metric={activeMetric} />}
          {all && show('stores') && <Stores data={data} hide={workspace.hideAmounts} />}
          {widgets.length === 0 && <p className="muted">هیچ بخشی برای نمایش در این داشبورد انتخاب نشده است.</p>}
        </>
      )}
    </>
  );
}

export function Dashboard({ workspace }: { workspace: Workspace }) {
  return <StorePage workspace={workspace} title="داشبورد" shape="figures">{(path, all) => <ReportView workspace={workspace} path={path} all={all} />}</StorePage>;
}
