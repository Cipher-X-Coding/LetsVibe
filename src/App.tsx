import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search, RefreshCw, Download, X, CheckCircle2, Moon, Sun, LayoutDashboard, TrendingUp,
  Package, Users, ShoppingBag, FileBarChart, PlugZap,
} from 'lucide-react';
import Sidebar, { type View } from './components/Sidebar';
import Overview from './views/Overview';
import Sales from './views/Sales';
import ProductsView from './views/Products';
import CustomersView from './views/Customers';
import OrdersView from './views/Orders';
import ReportView from './views/Report';
import ConnectView from './views/Connect';
import { generateDemoOrders, PRODUCTS } from './lib/data';
import { summarize, buildInsights } from './lib/analytics';
import { fetchWcOrders } from './lib/woocommerce';
import { faDate } from './lib/jalali';
import { CHANNELS, type Order, type Product, type DateRange, type WcConfig } from './lib/types';
import { exportOrdersCsv } from './lib/export';

const TITLES: Record<View, { title: string; crumb: string }> = {
  overview: { title: 'نمای کلی فروش', crumb: 'داشبورد' },
  sales: { title: 'فروش', crumb: 'گزارش‌ها' },
  products: { title: 'کالاها', crumb: 'گزارش‌ها' },
  customers: { title: 'مشتری‌ها', crumb: 'گزارش‌ها' },
  orders: { title: 'سفارش‌ها', crumb: 'فروشگاه' },
  report: { title: 'گزارش و خروجی', crumb: 'ابزارها' },
  connect: { title: 'اتصال فروشگاه', crumb: 'ابزارها' },
};

const PRESETS: { id: DateRange['preset']; label: string; days: number }[] = [
  { id: 'today', label: 'امروز', days: 1 },
  { id: '7d', label: '۷ روز اخیر', days: 7 },
  { id: '30d', label: '۳۰ روز اخیر', days: 30 },
  { id: '90d', label: '۹۰ روز اخیر', days: 90 },
  { id: '180d', label: '۱۸۰ روز اخیر', days: 180 },
  { id: '365d', label: 'یک سال اخیر', days: 365 },
];

const MOBILE_NAV: { id: View; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'نمای کلی', icon: LayoutDashboard },
  { id: 'sales', label: 'فروش', icon: TrendingUp },
  { id: 'products', label: 'کالاها', icon: Package },
  { id: 'customers', label: 'مشتری‌ها', icon: Users },
  { id: 'orders', label: 'سفارش‌ها', icon: ShoppingBag },
  { id: 'report', label: 'گزارش', icon: FileBarChart },
  { id: 'connect', label: 'اتصال', icon: PlugZap },
];

/** کاتالوگ نهایی = کاتالوگ پایه + هر محصولی که از ووکامرس/CSV آمده و در پایه نیست */
function buildCatalog(orders: Order[]): Product[] {
  const byId = new Map<number, Product>(PRODUCTS.map((p) => [p.id, p]));
  const byName = new Map<string, Product>(PRODUCTS.map((p) => [p.name, p]));
  let nextId = -1;
  for (const o of orders) {
    for (const it of o.items) {
      if (it.productId > 0 && !byId.has(it.productId) && !byName.has(it.name)) {
        const p: Product = {
          id: it.productId, name: it.name, category: it.category, brand: '—',
          price: it.unitPrice, cost: it.unitCost || Math.round(it.unitPrice * 0.65),
          stock: 999, rating: 0, reviews: 0, sku: `WC-${it.productId}`,
        };
        byId.set(p.id, p); byName.set(p.name, p);
      } else if (!byName.has(it.name)) {
        const p: Product = {
          id: nextId--, name: it.name, category: it.category, brand: '—',
          price: it.unitPrice, cost: it.unitCost || Math.round(it.unitPrice * 0.65),
          stock: 999, rating: 0, reviews: 0, sku: 'CSV',
        };
        byId.set(p.id, p); byName.set(p.name, p);
      }
    }
  }
  return [...byId.values()];
}

export default function App() {
  const [now] = useState(() => {
    const d = new Date();
    d.setHours(23, 59, 59, 999);
    return d.getTime();
  });
  const [allOrders, setAllOrders] = useState<Order[]>(() => generateDemoOrders(now));
  const [source, setSource] = useState<'demo' | 'woocommerce' | 'csv'>('demo');
  const [siteUrl, setSiteUrl] = useState('');
  const [storeName, setStoreName] = useState('فروشگاه اینترنتی لِتس‌وایب');
  const [syncedAt, setSyncedAt] = useState<number>(() => Date.now());

  const [view, setView] = useState<View>('overview');
  const [preset, setPreset] = useState<DateRange['preset']>('30d');
  const [compare, setCompare] = useState(true);
  const [category, setCategory] = useState('همه دسته‌ها');
  const [channel, setChannel] = useState('همه کانال‌ها');
  const [globalQuery, setGlobalQuery] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [sidebarSyncing, setSidebarSyncing] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('letsvibe.theme');
      if (saved === 'light' || saved === 'dark') return saved;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch { return 'light'; }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('letsvibe.theme', theme); } catch { /* ignore */ }
  }, [theme]);
  const toastTimer = useRef<number | undefined>(undefined);

  const toast = (msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 4200);
  };
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const days = PRESETS.find((p) => p.id === preset)?.days ?? 30;
  const from = now - (days - 1) * 86400000 - 86399999;
  const to = now;
  const autoGranularity: 'day' | 'week' | 'month' = days <= 31 ? 'day' : days <= 180 ? 'week' : 'month';

  const catalog = useMemo(() => buildCatalog(allOrders), [allOrders]);
  const categories = useMemo(
    () => ['همه دسته‌ها', ...new Set(allOrders.flatMap((o) => o.items.map((i) => i.category)))],
    [allOrders],
  );

  /** اعمال فیلتر دسته (فقط اقلام همان دسته می‌مانند) و کانال روی کل دیتاست */
  const filteredAll = useMemo(() => {
    let list = allOrders;
    if (channel !== 'همه کانال‌ها') list = list.filter((o) => o.channel === channel);
    if (category !== 'همه دسته‌ها') {
      list = list
        .map((o) => {
          const items = o.items.filter((it) => it.category === category);
          if (items.length === 0) return null;
          const subtotal = items.reduce((s, it) => s + it.unitPrice * it.qty, 0);
          const ratio = o.subtotal > 0 ? subtotal / o.subtotal : 1;
          const discount = Math.round(o.discount * ratio);
          return { ...o, items, subtotal, discount, total: subtotal - discount + o.shipping };
        })
        .filter(Boolean) as Order[];
    }
    return list;
  }, [allOrders, category, channel]);

  const cur = useMemo(() => filteredAll.filter((o) => o.ts >= from && o.ts <= to), [filteredAll, from, to]);
  const prev = useMemo(() => {
    const span = to - from;
    return filteredAll.filter((o) => o.ts >= from - span - 86400000 && o.ts < from);
  }, [filteredAll, from, to]);

  const insights = useMemo(
    () => buildInsights(cur, prev, summarize(cur), summarize(prev)),
    [cur, prev],
  );

  const handleConnect = (orders: Order[], url: string) => {
    setAllOrders(orders);
    setSource('woocommerce');
    const clean = url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    setSiteUrl(clean);
    setStoreName(clean || 'فروشگاه ووکامرس');
    setSyncedAt(Date.now());
    setView('overview');
    toast('فروشگاه وصل شد؛ گزارش‌ها از داده واقعی ساخته شدند');
  };

  const handleImportCsv = (orders: Order[], name: string) => {
    setAllOrders(orders);
    setSource('csv');
    setSiteUrl(name);
    setStoreName('داده واردشده از CSV');
    setSyncedAt(Date.now());
    setView('overview');
    toast('فایل وارد شد و گزارش‌ها به‌روز شدند');
  };

  const handleResetDemo = () => {
    setAllOrders(generateDemoOrders(now));
    setSource('demo');
    setSiteUrl('');
    setStoreName('فروشگاه اینترنتی لِتس‌وایب');
    setSyncedAt(Date.now());
  };

  const handleSidebarSync = async () => {
    if (sidebarSyncing) return;
    setSidebarSyncing(true);
    try {
      if (source === 'woocommerce') {
        const raw = localStorage.getItem('letsvibe.wc.config');
        if (!raw) throw new Error('تنظیمات اتصال یافت نشد');
        const cfg = JSON.parse(raw) as WcConfig;
        const orders = await fetchWcOrders(cfg);
        if (orders.length) { setAllOrders(orders); setSyncedAt(Date.now()); }
        toast('همه‌چیز به‌روز شد');
      } else {
        await new Promise((r) => setTimeout(r, 700));
        setSyncedAt(Date.now());
        toast(source === 'csv' ? 'داده‌های فایل به‌روز هستند' : 'دیتای نمایشی به‌روز شد');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'خطا در به‌روزرسانی');
    } finally {
      setSidebarSyncing(false);
    }
  };

  const meta = TITLES[view];

  return (
    <div className="app-shell">
      <Sidebar
        view={view} setView={setView}
        source={source} storeName={storeName} siteUrl={siteUrl}
        syncedAt={syncedAt} ordersCount={allOrders.length}
        onSync={handleSidebarSync} syncing={sidebarSyncing}
      />

      <div className="main">
        <div className="mobile-nav-bar">
          {MOBILE_NAV.map((it) => (
            <button key={it.id} className={view === it.id ? 'active' : ''} onClick={() => setView(it.id)}>
              <it.icon size={15} /> {it.label}
            </button>
          ))}
        </div>

        <header className="topbar">
          <div>
            <h1>{meta.title}</h1>
            <div className="crumbs">
              <span>لِتس‌وایب</span><span>/</span><span>{meta.crumb}</span><span>/</span>
              <span style={{ color: 'var(--ink)', fontWeight: 600 }}>{meta.title}</span>
            </div>
          </div>
          <div className="topbar-spacer" />
          <div className="search-box">
            <Search size={16} />
            <input
              value={globalQuery}
              onChange={(e) => { setGlobalQuery(e.target.value); if (e.target.value && view !== 'orders') setView('orders'); }}
              placeholder="جستجو: سفارش، مشتری، کالا…"
            />
            {globalQuery && (
              <button onClick={() => setGlobalQuery('')} style={{ border: 0, background: 'transparent', color: 'var(--ink-4)', display: 'grid', placeItems: 'center' }} title="پاک‌کردن جستجو">
                <X size={15} />
              </button>
            )}
          </div>
          <button
            className="icon-btn"
            title={theme === 'dark' ? 'حالت روشن' : 'حالت تیره'}
            onClick={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
            aria-label="تغییر حالت روشن و تیره"
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button className="icon-btn" title="به‌روزرسانی داده" onClick={handleSidebarSync} disabled={sidebarSyncing}>
            <RefreshCw size={17} style={sidebarSyncing ? { animation: 'spin .8s linear infinite' } : undefined} />
          </button>
          <button className="btn btn-ghost" onClick={() => exportOrdersCsv(cur)}>
            <Download size={15} /> <span className="btn-label">دانلود سفارش‌ها</span>
          </button>
        </header>

        <main className="content">
          <div className="filter-bar no-print">
            <div className="segmented" role="tablist" aria-label="بازه زمانی">
              {PRESETS.map((p) => (
                <button key={p.id} className={preset === p.id ? 'active' : ''} onClick={() => setPreset(p.id)}>{p.label}</button>
              ))}
            </div>
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="دسته‌بندی">
              {categories.map((c) => <option key={c}>{c}</option>)}
            </select>
            <select className="select" value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="کانال فروش">
              {['همه کانال‌ها', ...CHANNELS].map((c) => <option key={c}>{c}</option>)}
            </select>
            <label className="switch">
              <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
              <span className="switch-track" />
              مقایسه با دوره قبل
            </label>
            <div style={{ flex: 1 }} />
            <span className="filter-note">
              بازه نمایش: <b style={{ color: 'var(--ink)' }}>{faDate(from)}</b> تا <b style={{ color: 'var(--ink)' }}>{faDate(to)}</b>
              {' '}· آخرین به‌روزرسانی: {faDate(syncedAt, { short: true })}
            </span>
          </div>

          {view === 'overview' && (
            <Overview cur={cur} prev={prev} from={from} to={to} compare={compare} catalog={catalog}
              insights={insights} source={source} autoGranularity={autoGranularity} setView={setView} />
          )}
          {view === 'sales' && (
            <Sales cur={cur} prev={prev} from={from} to={to} compare={compare} autoGranularity={autoGranularity} />
          )}
          {view === 'products' && <ProductsView cur={cur} catalog={catalog} />}
          {view === 'customers' && <CustomersView cur={cur} all={filteredAll} />}
          {view === 'orders' && <OrdersView orders={cur} globalQuery={globalQuery} />}
          {view === 'report' && (
            <ReportView cur={cur} from={from} to={to} catalog={catalog} insights={insights} source={source} storeName={storeName} />
          )}
          {view === 'connect' && (
            <ConnectView source={source} syncedAt={syncedAt} ordersCount={allOrders.length}
              onConnect={handleConnect} onImportCsv={handleImportCsv} onResetDemo={handleResetDemo} toast={toast} />
          )}

          <footer style={{ marginTop: 34, fontSize: 12, color: 'var(--ink-4)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span>سیستم گزارش‌دهی فروش — متصل به ووکامرس (WooCommerce)</span>
            <span>·</span>
            <span>مبالغ به تومان و تاریخ‌ها شمسی‌اند</span>
            <span>·</span>
            <span>فروش خالص = سفارش‌های تکمیل‌شده + در حال آماده‌شدن؛ لغوشده و مرجوعی حساب نمی‌شوند</span>
          </footer>
        </main>
      </div>

      {toastMsg && (
        <div className="toast" role="status">
          <CheckCircle2 size={17} style={{ color: '#3dd68c', flexShrink: 0 }} />
          {toastMsg}
        </div>
      )}
    </div>
  );
}
