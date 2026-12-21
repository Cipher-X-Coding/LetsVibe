import {
  LayoutDashboard, TrendingUp, Package, Users, ShoppingBag,
  FileBarChart, PlugZap, BarChart3, RefreshCw, ChevronDown,
} from 'lucide-react';
import { num } from '../lib/format';
import { faDate } from '../lib/jalali';

export type View = 'overview' | 'sales' | 'products' | 'customers' | 'orders' | 'report' | 'connect';

const NAV: { section: string; items: { id: View; label: string; icon: typeof LayoutDashboard }[] }[] = [
  {
    section: 'گزارش‌ها',
    items: [
      { id: 'overview', label: 'نمای کلی', icon: LayoutDashboard },
      { id: 'sales', label: 'فروش', icon: TrendingUp },
      { id: 'products', label: 'کالاها', icon: Package },
      { id: 'customers', label: 'مشتری‌ها', icon: Users },
      { id: 'orders', label: 'سفارش‌ها', icon: ShoppingBag },
    ],
  },
  {
    section: 'ابزارها',
    items: [
      { id: 'report', label: 'گزارش و خروجی', icon: FileBarChart },
      { id: 'connect', label: 'اتصال فروشگاه', icon: PlugZap },
    ],
  },
];

interface Props {
  view: View;
  setView: (v: View) => void;
  source: 'demo' | 'woocommerce' | 'csv';
  storeName: string;
  siteUrl: string;
  syncedAt: number | null;
  ordersCount: number;
  onSync: () => void;
  syncing: boolean;
}

export default function Sidebar({ view, setView, source, storeName, siteUrl, syncedAt, ordersCount, onSync, syncing }: Props) {
  const connected = source !== 'demo';
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark"><BarChart3 size={23} strokeWidth={2.4} /></div>
        <div>
          <div className="brand-name">لِتس‌وایب</div>
          <div className="brand-sub">گزارش فروش فروشگاه شما</div>
        </div>
      </div>

      <button className="store-switcher" onClick={() => setView('connect')} title="تغییر فروشگاه / اتصال">
        <div className="store-avatar">ل‌و</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="store-name">{storeName}</div>
          <div className="store-url">{siteUrl || 'demo.letsvibe.ir'}</div>
        </div>
        <ChevronDown size={16} style={{ color: 'var(--ink-4)', flexShrink: 0 }} />
      </button>

      <nav className="nav">
        {NAV.map((sec) => (
          <div key={sec.section}>
            <div className="nav-section"><span className="nav-section-text">{sec.section}</span></div>
            {sec.items.map((it) => {
              const Icon = it.icon;
              return (
                <button
                  key={it.id}
                  className={`nav-item ${view === it.id ? 'active' : ''}`}
                  onClick={() => setView(it.id)}
                >
                  <Icon size={19} strokeWidth={view === it.id ? 2.4 : 2} />
                  <span className="nav-label">{it.label}</span>
                  {it.id === 'orders' && <span className="badge-count">{num(ordersCount)}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="sidebar-foot">
        <div className="conn-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className={`dot ${connected ? 'green' : 'amber'}`} />
            <h4>{connected ? (source === 'csv' ? 'خوانده‌شده از فایل' : 'متصل به فروشگاه شما') : 'حالت تمرینی'}</h4>
          </div>
          <p>
            {connected
              ? `آخرین به‌روزرسانی: ${syncedAt ? faDate(syncedAt, { short: true }) : '—'}`
              : 'الان داده نمونه می‌بینی. فروشگاه‌ات را وصل کن تا آمار واقعی خودت را ببینی.'}
          </p>
          <button className="btn btn-ghost btn-sm" style={{ marginTop: 9, width: '100%' }} onClick={onSync} disabled={syncing}>
            <RefreshCw size={15} style={syncing ? { animation: 'spin .8s linear infinite' } : undefined} />
            <span className="btn-label">{syncing ? 'در حال به‌روزرسانی…' : 'تازه‌سازی'}</span>
          </button>
        </div>
        <div className="user-row">
          <div className="user-avatar">م م</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="user-name">مدیر فروشگاه</div>
            <div className="user-role">مدیر سیستم</div>
          </div>
        </div>
      </div>
    </aside>
  );
}
