import {
  Store, Sun, Clock3, Package, Users, NotebookText,
  FileText, PlugZap, RefreshCw, ChevronDown,
} from 'lucide-react';
import { num } from '../lib/format';
import { faDate } from '../lib/jalali';

export type View = 'overview' | 'sales' | 'products' | 'customers' | 'orders' | 'report' | 'connect';

const NAV: { section: string; items: { id: View; label: string; icon: typeof Sun }[] }[] = [
  {
    section: 'نگاه به بازار',
    items: [
      { id: 'overview', label: 'بازار امروز', icon: Sun },
      { id: 'sales', label: 'شلوغی بازار', icon: Clock3 },
      { id: 'products', label: 'کالاها', icon: Package },
      { id: 'customers', label: 'مشتری‌ها', icon: Users },
      { id: 'orders', label: 'دفتر سفارش‌ها', icon: NotebookText },
    ],
  },
  {
    section: 'کارهای دکان',
    items: [
      { id: 'report', label: 'خلاصه و چاپ', icon: FileText },
      { id: 'connect', label: 'وصل کردن دکان', icon: PlugZap },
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
      <div className="tile-strip" aria-hidden="true" />
      <div className="brand">
        <div className="brand-mark"><Store size={22} strokeWidth={2.2} /></div>
        <div>
          <div className="brand-name">دخل‌وخرج</div>
          <div className="brand-sub">دفتر بازار دکان اینترنتی شما</div>
        </div>
      </div>

      <button className="store-switcher" onClick={() => setView('connect')} title="عوض کردن دکان / وصل کردن سایت">
        <div className="store-avatar">ل‌و</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="store-name">{storeName}</div>
          <div className="store-url">{siteUrl || 'demo.letsvibe.ir'}</div>
        </div>
        <ChevronDown size={16} style={{ color: '#8b9a8f', flexShrink: 0 }} />
      </button>

      <nav className="nav">
        {NAV.map((sec) => (
          <div key={sec.section}>
            <div className="nav-section">{sec.section}</div>
            {sec.items.map((it) => {
              const Icon = it.icon;
              return (
                <button
                  key={it.id}
                  className={`nav-item ${view === it.id ? 'active' : ''}`}
                  onClick={() => setView(it.id)}
                >
                  <Icon size={20} strokeWidth={view === it.id ? 2.4 : 2} />
                  {it.label}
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
            <h4>{connected ? (source === 'csv' ? 'از فایل می‌خواند' : 'به دکان شما وصل است') : 'دیتای تمرینی'}</h4>
          </div>
          <p>
            {connected
              ? `آخرین بار ${syncedAt ? faDate(syncedAt, { short: true }) : '—'} تازه شد`
              : 'الان عددهای نمونه می‌بینی تا با دفتر آشنا شوی. دکان واقعی‌ات را وصل کن تا اعداد خودت را ببینی.'}
          </p>
          <button className="btn btn-ghost btn-sm" style={{ marginTop: 9, width: '100%' }} onClick={onSync} disabled={syncing}>
            <RefreshCw size={15} style={syncing ? { animation: 'spin .8s linear infinite' } : undefined} />
            {syncing ? 'داریم تازه می‌کنیم…' : 'تازه کن'}
          </button>
        </div>
        <div className="user-row">
          <div className="user-avatar">م م</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="user-name">مدیر دکان</div>
            <div className="user-role">صاحب دخل‌وخرج</div>
          </div>
        </div>
      </div>
    </aside>
  );
}
