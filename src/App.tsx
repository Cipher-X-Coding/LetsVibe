import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search, RefreshCw, Download, X, CheckCircle2, Moon, Sun, LayoutDashboard, TrendingUp,
  Package, Users, ShoppingBag, FileBarChart, PlugZap,
} from 'lucide-react';
import MobileNav from './components/MobileNav';
import TopNav, { type View } from './components/TopNav';
import Overview from './views/Overview';
import Sales from './views/Sales';
import ProductsView from './views/Products';
import CustomersView from './views/Customers';
import OrdersView from './views/Orders';
import ReportView from './views/Report';
import GlobalReports from './views/GlobalReports';
import ControlRoom from './views/ControlRoom';
import ConnectView from './views/Connect';
import { PRODUCTS } from './lib/data';
import { STORES, loadActiveStoreId, saveActiveStoreId, storeOrders } from './lib/stores';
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
  global: { title: 'گزارش‌های جهانی', crumb: 'استانداردهای جهانی کسب‌وکار' },
  control: { title: 'اتاق کنترل', crumb: 'ابزارهای هوشمند مدیر' },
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
  const [storeId, setStoreId] = useState<string>(() => loadActiveStoreId());
  const [allOrders, setAllOrders] = useState<Order[]>(() => storeOrders(loadActiveStoreId(), now));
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

  const activateStore = (id: string) => {
    setStoreId(id);
    saveActiveStoreId(id);
    const st = STORES.find((x) => x.id === id);
    if (st) setStoreName(st.name);
    if (source === 'demo') setAllOrders(storeOrders(id, now));
    toast(`فروشگاه «${st?.name ?? id}» فعال شد`);
  };

  const handleResetDemo = () => {
    setAllOrders(storeOrders(storeId, now));
    setSource('demo');
    setSiteUrl('');
    setStoreName(STORES.find((x) => x.id === storeId)?.name ?? 'فروشگاه اینترنتی لِتس‌وایب');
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

  // در موبایل، جدول‌ها به لیست تبدیل می‌شوند؛ برچسب هر ستون از سطر عنوان خوانده و روی خانه‌ها گذاشته می‌شود
  useEffect(() => {
    let raf = 0;
    const labelTables = () => {
      document.querySelectorAll('main.content .tbl').forEach((tbl) => {
        if (tbl.closest('.keep-scroll')) return;
        const heads = tbl.querySelectorAll('thead th');
        if (!heads.length) return;
        tbl.querySelectorAll('tbody tr').forEach((tr) => {
          const cells = tr.querySelectorAll('td');
          if (cells.length !== heads.length) return;
          cells.forEach((td, i) => {
            if (i === 0) return;
            const label = heads[i]?.textContent?.trim();
            if (label) td.setAttribute('data-label', label);
          });
        });
      });
    };
    const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(labelTables); };
    labelTables();
    const root = document.querySelector('main.content');
    const mo = root ? new MutationObserver(schedule) : null;
    if (mo && root) mo.observe(root, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    return () => { mo?.disconnect(); cancelAnimationFrame(raf); window.removeEventListener('resize', schedule); };
  }, []);

  return (
    <div className="app-shell">
      <TopNav
        view={view} setView={setView}
        source={source} ordersCount={allOrders.length}
        onSync={handleSidebarSync} syncing={sidebarSyncing}
        theme={theme} onToggleTheme={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
        query={globalQuery}
        onQuery={(v) => { setGlobalQuery(v); if (v && view !== 'orders') setView('orders'); }}
      />
      <MobileNav
        view={view} setView={setView}
        theme={theme} onToggleTheme={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
      />

      <main className={`content view-${view}`}>
        <div className="page-head no-print">
          <div>
            <h1>{meta.title}</h1>
            <div className="page-sub">{meta.crumb} · {faDate(from)} تا {faDate(to)}</div>
          </div>
          <div style={{ flex: 1 }} />
          <button className="btn btn-primary" onClick={() => exportOrdersCsv(cur)}>
            <Download size={16} /> <span className="btn-label">دانلود سفارش‌ها</span>
          </button>
        </div>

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
              all={filteredAll} insights={insights} source={source} autoGranularity={autoGranularity} setView={setView} />
          )}
          {view === 'sales' && (
            <Sales cur={cur} prev={prev} from={from} to={to} compare={compare} autoGranularity={autoGranularity} />
          )}
          {view === 'products' && <ProductsView cur={cur} catalog={catalog} />}
          {view === 'customers' && <CustomersView cur={cur} all={filteredAll} />}
          {view === 'orders' && <OrdersView orders={cur} globalQuery={globalQuery} />}
          {view === 'global' && (
            <GlobalReports cur={cur} prev={prev} all={filteredAll} catalog={catalog} from={from} to={to} source={source} />
            )}
            {view === 'control' && (
              <ControlRoom cur={cur} prev={prev} all={filteredAll} catalog={catalog} from={from} to={to} source={source} now={now} storeId={storeId} onActivateStore={activateStore} />
          )}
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

      {toastMsg && (
        <div className="toast" role="status">
          <CheckCircle2 size={17} style={{ color: '#3dd68c', flexShrink: 0 }} />
          {toastMsg}
        </div>
      )}
    </div>
  );
}
