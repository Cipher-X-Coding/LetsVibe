import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation } from 'react-router';
import {
  api, type DisplayOrder, type DisplayOrders, type Metrics, type Report, type Store, type Workspace,
} from '../api';
import { Chart } from '../Chart';
import { StoreGlobe } from '../Globe';
import { chime, saleSound, setSaleSound } from '../celebrate';
import { useLive } from '../Filters';
import { Icon } from '../icons';
import { Loader, Logo, useLoad } from '../ui';
import { secret, usePrivacy } from '../privacy';

type Metric = keyof Metrics;
const METRICS: Metric[] = ['netSales', 'total', 'orders', 'averageOrder', 'items', 'discount', 'refunds', 'tax', 'shipping'];
const COUNTS = new Set<Metric>(['orders', 'items']);
const LABELS: Record<Metric, string> = {
  netSales: 'Total sales', total: 'Gross sales', orders: 'Orders', averageOrder: 'Avg. order value', items: 'Items',
  discount: 'Discounts', refunds: 'Refunds', tax: 'Tax', shipping: 'Shipping',
};
const STATUS: Record<string, string> = {
  completed: 'Paid', processing: 'Processing', refunded: 'Refunded', cancelled: 'Cancelled', failed: 'Failed',
};

const enNumber = (value: number, decimals = 2) => value.toLocaleString('en-US', { maximumFractionDigits: decimals });

function tvMoney(value: number, currency: string, hidden = false, exact = false) {
  const code = currency === 'IR' ? 'IRT' : currency;
  const noDecimals = code === 'IRT' || code === 'IRR';
  let formatted: string;
  try {
    formatted = new Intl.NumberFormat('en-US', {
      style: 'currency', currency: code,
      minimumFractionDigits: exact && !noDecimals ? 2 : 0,
      maximumFractionDigits: noDecimals ? 0 : 2,
    }).format(value);
  } catch {
    formatted = `${enNumber(value, noDecimals ? 0 : 2)} ${code}`;
  }
  return hidden ? secret(formatted) : formatted;
}

function periodMonth(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(value.getTime()) ? '' : value.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
}

function pointLabel(point: { day: string; hour?: number }, unit: Report['unit']) {
  if (unit === 'hour') return `${String(point.hour ?? 0).padStart(2, '0')}:00`;
  const date = new Date(`${point.day}T00:00:00Z`);
  if (unit === 'month') return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  if (unit === 'year') return String(date.getUTCFullYear());
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function pointShort(point: { day: string; hour?: number }, unit: Report['unit'], index: number, length: number) {
  if (unit === 'hour') return index % 4 === 0 || index === length - 1 ? `${String(point.hour ?? 0).padStart(2, '0')}:00` : '';
  const date = new Date(`${point.day}T00:00:00Z`);
  if (unit === 'month') return index === 0 || index === length - 1
    ? date.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }) : '';
  if (unit === 'year') return String(date.getUTCFullYear());
  if (index % 7 !== 0 && index !== length - 1) return '';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function TvChange({ now, before }: { now: number; before: number }) {
  if (!before) return <span className="muted change">—</span>;
  const change = ((now - before) / Math.abs(before)) * 100;
  const good = change > 0;
  return <span className={`change ${Math.abs(change) < 0.05 ? 'muted' : good ? 'up' : 'down'}`}>
    {change > 0 ? '↑' : change < 0 ? '↓' : ''} {enNumber(Math.abs(change), 1)}%
  </span>;
}

function orderTime(order: DisplayOrder) {
  return new Date(order.at).toLocaleString('en-US', {
    timeZone: order.timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

function orderClock(order: DisplayOrder) {
  return new Date(order.at).toLocaleTimeString('en-US', {
    timeZone: order.timeZone, hour: '2-digit', minute: '2-digit',
  });
}

function TvClock({ timeZone, compact = false }: { timeZone?: string; compact?: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const clock = now.toLocaleTimeString('en-US', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const today = now.toLocaleDateString('en-US', { timeZone, weekday: 'short', day: 'numeric', month: 'short' });
  const shortDate = now.toLocaleDateString('en-US', { timeZone, weekday: 'short', day: 'numeric', month: 'short' });
  return <span className="tv-clock" dir="ltr">{compact ? shortDate : `${today} · ${clock}`}</span>;
}

// Fixed-seed stars keep the TV composition stable between polls and renders.
let starSeed = 0x51a7c3;
const nextStar = () => {
  starSeed = (starSeed * 1664525 + 1013904223) >>> 0;
  return starSeed / 2 ** 32;
};
const STARS = Array.from({ length: 170 }, (_, index) => ({
  x: nextStar() * 1600, y: nextStar() * 1000, r: .55 + nextStar() * 1.25,
  opacity: .22 + nextStar() * .65, warm: index % 9 === 0,
}));

function StarField() {
  return <svg className="tv-stars" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {STARS.map((star, index) => <circle key={index} cx={star.x} cy={star.y} r={star.r}
      fill={star.warm ? '#f7d9a0' : '#dbeafe'} opacity={star.opacity} />)}
  </svg>;
}

interface BoardProps {
  workspace: Workspace;
  workspaces: Workspace[];
  onWorkspaceChange: (id: string) => void;
  stores: Store[];
  storeId: string;
  storeName: string;
  onStoreChange: (id: string) => void;
  path: string;
  query: string;
  channel: string;
  metric: Metric;
}

function DisplayBoard({
  workspace, workspaces, onWorkspaceChange, stores, storeId, storeName, onStoreChange, path, query, channel, metric: askedMetric,
}: BoardProps) {
  const all = storeId === 'all';
  const metric = workspace.hideAmounts && !COUNTS.has(askedMetric) ? 'orders' : askedMetric;
  const channelSuffix = channel === '*' ? '' : `&channel=${encodeURIComponent(channel)}`;
  const reportQuery = query || 'preset=month&unit=day';
  const loadReport = useCallback(
    () => api<Report>(`${path}/report?${reportQuery}${channelSuffix}`),
    [path, reportQuery, channelSuffix],
  );
  const loadOrders = useCallback(
    () => api<DisplayOrders>(`${path}/display/orders?limit=24${channelSuffix}`),
    [path, channelSuffix],
  );
  // A TV should notice a new sale in seconds, rather than wait for the normal
  // half-minute dashboard refresh.
  const { data: report, error: reportError } = useLive(loadReport, 5_000);
  const { data: orderData, error: ordersError } = useLive(loadOrders, 5_000);
  const orders = orderData?.lookup ? orderData.orders ?? [] : [];
  const latest = orders[0];
  const seen = useRef(new Set<string>());
  const initialized = useRef(false);
  const [freshKeys, setFreshKeys] = useState<string[]>([]);
  const [sound, setSound] = useState(saleSound);
  const hidden = usePrivacy();
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const changed = () => setFullscreen(!!document.fullscreenElement);
    changed();
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  useEffect(() => {
    if (!orderData) return;
    const incoming = orderData.lookup ? orderData.orders : [];
    const fresh = initialized.current ? incoming.filter((order) => !seen.current.has(order.key)) : [];
    for (const order of incoming) seen.current.add(order.key);
    initialized.current = true;
    if (!fresh.length) return;
    setFreshKeys(fresh.map((order) => order.key));
    if (sound) chime();
  }, [orderData, sound]);
  useEffect(() => {
    if (!freshKeys.length) return;
    const timer = setTimeout(() => setFreshKeys([]), 8_000);
    return () => clearTimeout(timer);
  }, [freshKeys]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // Some TV browsers expose the page but not the Fullscreen API. The page
      // itself is already a standalone, full-viewport display.
    }
  };
  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    setSaleSound(next);
  };

  const selectedStore = all ? stores[0] : stores.find((store) => store.id === storeId);
  const zone = orders[0]?.timeZone ?? selectedStore?.timezone;
  const month = report ? periodMonth(report.period.to) : '';
  const comparedMonth = report ? periodMonth(report.comparedPeriod.to) : '';
  const formatMoney = (value: number, exact = false) => report
    ? tvMoney(value, report.shownCurrency, hidden, exact) : '';
  const formatMetric = (value: number) => COUNTS.has(metric) && report
    ? enNumber(value, 0)
    : formatMoney(value);
  const points = report?.series.map((point, index) => ({
    label: pointLabel(point, report.unit),
    short: pointShort(point, report.unit, index, report.series.length),
    value: point[metric],
    previous: report.previousSeries[index]?.[metric], previousLabel: report.previousSeries[index] && pointLabel(report.previousSeries[index], report.unit),
  })) ?? [];
  const peakIndex = points.reduce((best, point, index) => point.value > points[best]!.value ? index : best, 0);
  const peak = points.length ? points[peakIndex] : undefined;
  const peakPrevious = report?.previousSeries[peakIndex]?.[metric];
  const latestDelta = latest && orderData?.amounts && latest.amount !== undefined && !hidden
    ? `${latest.amount >= 0 ? '+' : ''}${tvMoney(latest.amount, latest.currency, false, true)}` : null;
  const isFresh = !!latest && freshKeys.includes(latest.key);
  const amount = (order: DisplayOrder) => !orderData?.lookup || order.amount === undefined || !orderData.amounts ? null
    : <strong className="tv-amount">{tvMoney(order.amount, order.currency, hidden, true)}</strong>;

  return (
    <div className="tv-page">
      <div className="tv-aurora" aria-hidden="true"><StarField /><i /><i /><i /></div>
      <header className="tv-header">
        <div className="tv-brand">
          <span className="tv-brand-name">{storeName || workspace.name}</span>
          <span className="tv-brand-divider" aria-hidden="true">|</span>
          <span>Sales dashboard</span>
        </div>
        <div className="tv-header-status">
          <span className="tv-live"><i /> Live</span>
          <TvClock timeZone={zone} compact />
        </div>
      </header>

      <main className="tv-main">
        <section className="tv-trend" aria-label="Sales trend">
          <div className="tv-sales-total">
            <span className="tv-sales-label">{LABELS[metric]}{report ? ` · ${month}` : ' · selected period'}</span>
            <div className="tv-sales-total-line">
              <strong>{report ? formatMetric(report.totals[metric]) : '—'}</strong>
              {latestDelta && <span className="tv-delta">{latestDelta}</span>}
            </div>
            {report && <span className="tv-sales-vs"><TvChange now={report.totals[metric]} before={report.previousTotals[metric]} /><span>vs {comparedMonth}</span></span>}
          </div>
          <div className="tv-sales-stats">
            <div><span>Orders · {month || 'period'}</span><strong>{report ? enNumber(report.totals.orders, 0) : '—'}</strong></div>
            {workspace.hideAmounts ? (
              <div><span>Items · {month || 'period'}</span><strong>{report ? enNumber(report.totals.items, 0) : '—'}</strong></div>
            ) : (
              <div><span>Avg. order value</span><strong>{report ? formatMoney(report.totals.averageOrder, true) : '—'}</strong></div>
            )}
          </div>
          <div className="tv-sales-secondary">
            <span>{peak ? `Peak day · ${peak.label}` : 'Peak day'}</span>
            <div className="tv-sales-secondary-line">
              <strong>{peak ? formatMetric(peak.value) : '—'}</strong>
            </div>
            {peak && <span className="tv-sales-vs"><TvChange now={peak.value} before={peakPrevious ?? 0} /><span>vs previous</span></span>}
          </div>
          <div className="tv-chart-heading"><span>Sales by day · {month || 'period'}</span>{peak && <span>{peak.label} · {formatMetric(peak.value)}</span>}</div>
          {report ? <Chart money={!COUNTS.has(metric)} format={formatMetric} points={points} />
            : <div className="tv-loading"><Loader /></div>}
          {reportError && <p className="error">{reportError}</p>}
        </section>

        <section className="tv-globe-panel" aria-label="Live order globe">
          <div className="tv-globe-stage">
            <StoreGlobe orders={orders} freshKeys={freshKeys} />
          </div>
        </section>

        <section className="tv-orders" aria-label="Live orders">
          <div className="tv-orders-head">
            <h2>Live orders</h2>
            <span className="tv-count">{!orderData ? '…' : orderData.lookup ? enNumber(orders.length, 0) : '—'}</span>
          </div>
          {ordersError && <p className="error">{ordersError}</p>}
          {orderData && !orderData.lookup ? (
            <div className="tv-permission"><Icon name="bell" /><p>Details require <b>lookup</b> permission.</p></div>
          ) : !orderData ? <div className="tv-loading"><Loader /></div> : !!orders.length ? (
            <ol className="tv-live-orders" aria-live="polite">
              {orders.slice(0, 10).map((order, index) => {
                const fresh = freshKeys.includes(order.key);
                return (
                  <li key={order.key} className={`${index === 0 ? 'is-latest' : ''} ${fresh ? 'is-fresh' : ''}`}
                    title={`Order ${order.number} · ${STATUS[order.status] ?? order.status}`}>
                    {index === 0 && isFresh && <div className="tv-particles" aria-hidden="true">{Array.from({ length: 16 }, (_, i) => <i key={i}
                      style={{ '--angle': `${i * 137}deg`, '--delay': `${i * 25}ms` } as CSSProperties} />)}</div>}
                    <span className="tv-order-check"><Icon name="check" size={14} /></span>
                    <div className="tv-order-value">{amount(order) ?? <span className="tv-amount-muted">—</span>}</div>
                    <div className="tv-order-copy">
                      <div className="tv-order-title">
                        <b>{order.products.length ? order.products.join(', ') : `Order ${order.number}`}</b>
                        <time title={orderTime(order)}>{orderClock(order)}</time>
                      </div>
                      <div className="tv-order-meta">
                        <span>{order.customerName || 'Customer'} · {order.storeName}</span>
                        <small>#{order.number} · {STATUS[order.status] ?? order.status}</small>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <div className="tv-waiting">
              <span className="tv-radar" aria-hidden="true"><i /><i /><b><Icon name="bell" size={28} /></b></span>
              <h3>Waiting for a new order…</h3>
              <p>New sales will appear here automatically.</p>
            </div>
          )}
        </section>
      </main>

      <footer className="tv-footer">
        <div className="tv-footer-store">
          <span><i className="tv-footer-dot" /> {all ? 'All stores' : storeName}</span>
          <div className="tv-selects">
            {workspaces.length > 1 && (
              <select aria-label="Workspace" value={workspace.id} onChange={(e) => onWorkspaceChange(e.target.value)}>
                {workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            )}
            {stores.length > 1 && (
              <select aria-label="Store" value={storeId} onChange={(e) => onStoreChange(e.target.value)}>
                <option value="all">All stores</option>
                {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
              </select>
            )}
          </div>
        </div>
        <div className="tv-footer-period"><span>{month || 'Live'} orders</span><span className="tv-globe-live"><i /> Live</span></div>
        <div className="tv-footer-actions">
          <button type="button" className="tv-icon-button" onClick={toggleSound} aria-pressed={sound}
            aria-label={sound ? 'Mute sound' : 'Enable sound'} title={sound ? 'Mute sound' : 'Enable sound'}>
            <Icon name={sound ? 'volume' : 'volumeOff'} /><span className="sr-only">{sound ? 'Sound on' : 'Sound off'}</span>
          </button>
          <button type="button" className="tv-icon-button" onClick={() => void toggleFullscreen()}
            aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}>
            <Icon name={fullscreen ? 'minimize' : 'expand'} /><span className="sr-only">{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</span>
          </button>
          <Link className="tv-exit" to="/" aria-label="Exit" title="Exit" onClick={() => { if (document.fullscreenElement) void toggleFullscreen(); }}>
            <Icon name="logout" /><span className="sr-only">Exit</span>
          </Link>
        </div>
        <span className="tv-update">Updates every 5 seconds</span>
      </footer>
    </div>
  );
}

interface DisplayPageProps {
  workspace: Workspace;
  workspaces: Workspace[];
  onWorkspaceChange: (id: string) => void;
}

export function OrderDisplay({ workspace, workspaces, onWorkspaceChange }: DisplayPageProps) {
  const location = useLocation();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const requested = params.get('store');
  const [selected, setSelected] = useState(requested ?? '');
  useEffect(() => setSelected(requested ?? ''), [requested, workspace.id]);
  const loadStores = useCallback(() => api<Store[]>(`workspaces/${workspace.id}/stores`), [workspace.id]);
  const { data: stores, error } = useLoad(loadStores);

  const all = selected === 'all' && (stores?.length ?? 0) > 1;
  const storeId = all ? 'all' : stores?.find((store) => store.id === selected)?.id ?? stores?.[0]?.id ?? '';
  const storeName = all ? 'All stores' : stores?.find((store) => store.id === storeId)?.name ?? '';
  const path = storeId ? `workspaces/${workspace.id}/stores/${storeId}` : '';
  const query = useMemo(() => {
    const out = new URLSearchParams();
    for (const key of ['preset', 'from', 'to', 'compare', 'unit', 'currency']) {
      const value = params.get(key);
      if (value) out.set(key, value);
    }
    const preset = params.get('preset') ?? 'month';
    if (!params.has('preset')) out.set('preset', 'month');
    if (!params.has('unit') && (preset === 'today' || preset === 'yesterday')) out.set('unit', 'hour');
    else if (!params.has('unit')) out.set('unit', 'day');
    return out.toString();
  }, [params]);
  const channel = params.has('channel') ? params.get('channel') ?? '' : '*';
  const requestedMetric = params.get('metric') as Metric;
  const metric = METRICS.includes(requestedMetric) ? requestedMetric : workspace.hideAmounts ? 'orders' : 'netSales';

  if (!stores) {
    return <div className="tv-page tv-boot"><Logo />{error ? <p className="error">{error}</p> : <Loader />}<Link to="/">Back to dashboard</Link></div>;
  }
  if (!path) {
    return <div className="tv-page tv-boot"><Logo /><h1>No store is available yet</h1><Link to="/stores">Manage stores</Link></div>;
  }
  return <DisplayBoard key={`${workspace.id}:${path}:${channel}:${query}`} workspace={workspace} workspaces={workspaces}
    onWorkspaceChange={onWorkspaceChange} stores={stores} storeId={storeId} storeName={storeName}
    onStoreChange={setSelected} path={path} query={query} channel={channel} metric={metric} />;
}
