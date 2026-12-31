import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation } from 'react-router';
import {
  api, currencyName, type DisplayOrder, type DisplayOrders, type Metrics, type Report, type Store, type Workspace,
} from '../api';
import { Chart } from '../Chart';
import { StoreGlobe } from '../Globe';
import { chime, saleSound, setSaleSound } from '../celebrate';
import { amountIn, Change, number, useLive } from '../Filters';
import { Icon } from '../icons';
import { chartLabel, chartShort } from '../report-label';
import { Loader, Logo, useLoad } from '../ui';
import { secret, usePrivacy } from '../privacy';

type Metric = keyof Metrics;
const METRICS: Metric[] = ['netSales', 'total', 'orders', 'averageOrder', 'items', 'discount', 'refunds', 'tax', 'shipping'];
const COUNTS = new Set<Metric>(['orders', 'items']);
const LABELS: Record<Metric, string> = {
  netSales: 'فروش خالص کالا', total: 'کل مبلغ دریافتی', orders: 'تعداد سفارش', averageOrder: 'میانگین سبد',
  items: 'تعداد اقلام', discount: 'تخفیف', refunds: 'مرجوعی', tax: 'مالیات', shipping: 'هزینهٔ ارسال',
};
const STATUS: Record<string, string> = {
  completed: 'پرداخت‌شده', processing: 'در حال پردازش', refunded: 'مرجوعی', cancelled: 'لغوشده', failed: 'ناموفق',
};

const money = (value: number, currency: string) =>
  `${number(value, currency === 'IRT' || currency === 'IRR' ? 0 : 2)} ${currencyName(currency)}`;

function orderTime(order: DisplayOrder) {
  return new Date(order.at).toLocaleString('fa-IR', {
    timeZone: order.timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

function orderClock(order: DisplayOrder) {
  return new Date(order.at).toLocaleTimeString('fa-IR', {
    timeZone: order.timeZone, hour: '2-digit', minute: '2-digit',
  });
}

function TvClock({ timeZone, compact = false }: { timeZone?: string; compact?: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const clock = now.toLocaleTimeString('fa-IR', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const today = now.toLocaleDateString('fa-IR', { timeZone, weekday: 'long', day: 'numeric', month: 'long' });
  const shortDate = now.toLocaleDateString('fa-IR', { timeZone, day: 'numeric', month: 'short' });
  return <span className="tv-clock">{compact ? shortDate : `${today} · ${clock}`}</span>;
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
  const reportQuery = query || 'preset=today&unit=hour';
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
  const orders = orderData?.orders ?? [];
  const globeCount = !orderData || !orderData.lookup ? '—' : number(orders.length);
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
    const incoming = orderData.orders;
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
  const formatMoney = (value: number) => report
    ? `${amountIn(report.currency)(value)} ${currencyName(report.shownCurrency)}` : '';
  const formatMetric = (value: number) => COUNTS.has(metric) && report
    ? number(value)
    : formatMoney(value);
  const points = report?.series.map((point, index) => {
    const before = report.previousSeries[index];
    return {
      label: chartLabel(point, report.unit), short: chartShort(point, report.unit), value: point[metric],
      previous: before?.[metric], previousLabel: before && chartLabel(before, report.unit),
    };
  }) ?? [];
  const isFresh = !!latest && freshKeys.includes(latest.key);
  const amount = (order: DisplayOrder) => !orderData?.lookup || order.amount === undefined || !orderData.amounts ? null
    : <strong className="tv-amount">{hidden ? secret(money(order.amount, order.currency)) : money(order.amount, order.currency)}</strong>;

  return (
    <div className="tv-page">
      <div className="tv-aurora" aria-hidden="true"><i /><i /><i /></div>
      <header className="tv-header">
        <div className="tv-brand"><Logo /><span>نمایش زندهٔ فروشگاه</span></div>
        <div className="tv-selects">
          {workspaces.length > 1 && (
            <select aria-label="فضای کاری" value={workspace.id} onChange={(e) => onWorkspaceChange(e.target.value)}>
              {workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          )}
          {stores.length > 1 && (
            <select aria-label="فروشگاه" value={storeId} onChange={(e) => onStoreChange(e.target.value)}>
              <option value="all">همهٔ فروشگاه‌ها</option>
              {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
            </select>
          )}
        </div>
        <div className="tv-header-actions">
          <span className="tv-live"><i /> زنده</span>
          <TvClock timeZone={zone} compact />
          <button type="button" className="tv-icon-button" onClick={toggleSound} aria-pressed={sound}
            aria-label={sound ? 'خاموش‌کردن صدا' : 'روشن‌کردن صدا'} title={sound ? 'خاموش‌کردن صدا' : 'روشن‌کردن صدا'}>
            <Icon name={sound ? 'volume' : 'volumeOff'} /><span>{sound ? 'صدا روشن' : 'صدا خاموش'}</span>
          </button>
          <button type="button" className="tv-icon-button" onClick={() => void toggleFullscreen()}
            aria-label={fullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'} title={fullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'}>
            <Icon name={fullscreen ? 'minimize' : 'expand'} /><span>{fullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'}</span>
          </button>
          <Link className="tv-exit" to="/" onClick={() => { if (document.fullscreenElement) void toggleFullscreen(); }}>خروج</Link>
        </div>
      </header>

      <main className="tv-main">
        <section className="tv-trend" aria-label="روند فروش">
          <div className="tv-sales-head">
            <span className="tv-eyebrow">نمای کلی فروش</span>
            <span className="tv-period">{report ? 'دورهٔ انتخابی' : 'در حال دریافت…'}</span>
          </div>
          <div className="tv-sales-total">
            <span>{LABELS[metric]}</span>
            <strong>{report ? formatMetric(report.totals[metric]) : '—'}</strong>
            {report && <div className="tv-sales-delta"><Change now={report.totals[metric]} before={report.previousTotals[metric]} /></div>}
          </div>
          <div className="tv-sales-stats">
            <div><span>تعداد سفارش</span><strong>{report ? number(report.totals.orders) : '—'}</strong></div>
            {workspace.hideAmounts ? (
              <div><span>تعداد اقلام</span><strong>{report ? number(report.totals.items) : '—'}</strong></div>
            ) : (
              <div><span>میانگین سبد</span><strong>{report ? formatMoney(report.totals.averageOrder) : '—'}</strong></div>
            )}
          </div>
          {report ? <Chart money={!COUNTS.has(metric)} format={formatMetric} points={points} />
            : <div className="tv-loading"><Loader /></div>}
          {reportError && <p className="error">{reportError}</p>}
        </section>

        <section className="tv-globe-panel" aria-label="کرهٔ زندهٔ سفارش‌ها">
          <div className="tv-globe-stage">
            <div className="tv-globe-topline">
              <span className="tv-globe-live"><i /> LIVE</span>
              <span>نقشهٔ نمادین سفارش‌ها</span>
            </div>
            <StoreGlobe orders={orders} freshKeys={freshKeys} />
            <div className="tv-globe-caption">
              <span className="tv-globe-live"><i /> {orderData?.lookup === false ? 'نمایش زندهٔ فروشگاه' : 'در حال دریافت سفارش'}</span>
              <strong>{globeCount}</strong>
              <span>{orderData?.lookup === false ? 'جزئیات سفارش‌ها محدود است' : 'سفارش‌های اخیر'}</span>
            </div>
            <span className="tv-globe-note">نقاط کره نمادین‌اند، نه موقعیت مکانی</span>
          </div>
        </section>

        <section className="tv-orders" aria-label="سفارش‌های زنده">
          <div className="tv-section-head">
            <div><span className="tv-eyebrow">از سایت شما</span><h2>سفارش‌های زنده</h2></div>
            <span className="tv-count">{!orderData ? 'در حال دریافت…' : orderData.lookup ? `${number(orders.length)} سفارش اخیر` : '—'}</span>
          </div>
          {ordersError && <p className="error">{ordersError}</p>}
          {orderData && !orderData.lookup ? (
            <div className="tv-permission"><Icon name="bell" /><p>برای دیدن جزئیات سفارش‌ها، دسترسی <b>lookup</b> لازم است.</p></div>
          ) : !orderData ? <div className="tv-loading"><Loader /></div> : !!orders.length ? (
            <ol className="tv-live-orders" aria-live="polite">
              {orders.slice(0, 8).map((order, index) => {
                const fresh = freshKeys.includes(order.key);
                return (
                  <li key={order.key} className={`${index === 0 ? 'is-latest' : ''} ${fresh ? 'is-fresh' : ''}`}>
                    {index === 0 && isFresh && <div className="tv-particles" aria-hidden="true">{Array.from({ length: 16 }, (_, i) => <i key={i}
                      style={{ '--angle': `${i * 137}deg`, '--delay': `${i * 25}ms` } as CSSProperties} />)}</div>}
                    <span className="tv-order-check"><Icon name="check" size={16} /></span>
                    <div className="tv-order-copy">
                      <div className="tv-order-title">
                        <b>{order.products.length ? order.products.join('، ') : `سفارش ${order.number}`}</b>
                        <time title={orderTime(order)}>{orderClock(order)}</time>
                      </div>
                      <span>{order.customerName || 'مشتری'} · {order.storeName}</span>
                      <small>#{order.number} · {STATUS[order.status] ?? order.status}</small>
                    </div>
                    <div className="tv-order-value">{amount(order)}</div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <div className="tv-waiting">
              <span className="tv-radar" aria-hidden="true"><i /><i /><b><Icon name="bell" size={28} /></b></span>
              <h3>منتظر سفارش تازه…</h3>
              <p>به محض ثبت سفارش در سایت، اینجا با انیمیشن ظاهر می‌شود.</p>
            </div>
          )}
        </section>
      </main>

      <footer className="tv-footer">
        <span><i className="tv-footer-dot" /> {all ? 'همهٔ فروشگاه‌ها' : storeName}</span>
        <TvClock timeZone={zone} />
        <span>به‌روزرسانی خودکار هر ۵ ثانیه</span>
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
  const storeName = all ? 'همهٔ فروشگاه‌ها' : stores?.find((store) => store.id === storeId)?.name ?? '';
  const path = storeId ? `workspaces/${workspace.id}/stores/${storeId}` : '';
  const query = useMemo(() => {
    const out = new URLSearchParams();
    for (const key of ['preset', 'from', 'to', 'compare', 'unit', 'currency']) {
      const value = params.get(key);
      if (value) out.set(key, value);
    }
    const preset = params.get('preset') ?? 'today';
    if (!params.has('preset')) out.set('preset', 'today');
    if (!params.has('unit') && (preset === 'today' || preset === 'yesterday')) out.set('unit', 'hour');
    return out.toString();
  }, [params]);
  const channel = params.has('channel') ? params.get('channel') ?? '' : '*';
  const requestedMetric = params.get('metric') as Metric;
  const metric = METRICS.includes(requestedMetric) ? requestedMetric : workspace.hideAmounts ? 'orders' : 'netSales';

  if (!stores) {
    return <div className="tv-page tv-boot"><Logo />{error ? <p className="error">{error}</p> : <Loader />}<Link to="/">بازگشت به داشبورد</Link></div>;
  }
  if (!path) {
    return <div className="tv-page tv-boot"><Logo /><h1>هنوز فروشگاهی در دسترس نیست</h1><Link to="/stores">مدیریت فروشگاه‌ها</Link></div>;
  }
  return <DisplayBoard key={`${workspace.id}:${path}:${channel}:${query}`} workspace={workspace} workspaces={workspaces}
    onWorkspaceChange={onWorkspaceChange} stores={stores} storeId={storeId} storeName={storeName}
    onStoreChange={setSelected} path={path} query={query} channel={channel} metric={metric} />;
}
