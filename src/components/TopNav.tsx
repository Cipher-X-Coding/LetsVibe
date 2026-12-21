import { BarChart3, Moon, RefreshCw, Search, Sun, X } from 'lucide-react';
import { num } from '../lib/format';

export type View = 'overview' | 'sales' | 'products' | 'customers' | 'orders' | 'global' | 'control' | 'report' | 'connect';

const LINKS: { id: View; label: string }[] = [
  { id: 'overview', label: 'نمای کلی' },
  { id: 'sales', label: 'فروش' },
  { id: 'products', label: 'کالاها' },
  { id: 'customers', label: 'مشتری‌ها' },
  { id: 'orders', label: 'سفارش‌ها' },
  { id: 'global', label: 'گزارش‌های جهانی' },
  { id: 'control', label: 'اتاق کنترل' },
  { id: 'report', label: 'خلاصه و چاپ' },
  { id: 'connect', label: 'اتصال فروشگاه' },
];

interface Props {
  view: View;
  setView: (v: View) => void;
  source: 'demo' | 'woocommerce' | 'csv';
  ordersCount: number;
  onSync: () => void;
  syncing: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  query: string;
  onQuery: (v: string) => void;
}

export default function TopNav({ view, setView, source, ordersCount, onSync, syncing, theme, onToggleTheme, query, onQuery }: Props) {
  const connected = source !== 'demo';
  return (
    <header className="topnav">
      <div className="topnav-inner">
        <button className="top-brand" onClick={() => setView('overview')} aria-label="لِتس‌وایب — نمای کلی">
          <span className="top-logo"><BarChart3 size={17} strokeWidth={2.5} /></span>
          <span>لِتس‌وایب</span>
        </button>

        <nav className="top-links" aria-label="ناوبری اصلی">
          {LINKS.map((l) => (
            <button key={l.id} className={`top-link ${view === l.id ? 'active' : ''}`} onClick={() => setView(l.id)}>
              {l.label}
              {l.id === 'orders' && <span className="top-badge">{num(ordersCount)}</span>}
            </button>
          ))}
        </nav>

        <div className="top-actions">
          <div className="search-box top-search">
            <Search size={15} />
            <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="جستجو…" aria-label="جستجو" />
            {query && (
              <button onClick={() => onQuery('')} style={{ border: 0, background: 'transparent', color: 'var(--ink-4)', display: 'grid', placeItems: 'center' }} title="پاک‌کردن جستجو">
                <X size={14} />
              </button>
            )}
          </div>

          <span className="conn-pill" title={connected ? 'متصل به فروشگاه شما' : 'حالت نمایشی با داده نمونه'}>
            <span className={`dot ${connected ? 'green' : 'amber'}`} />
            {connected ? 'متصل' : 'نمایشی'}
          </span>

          <button className="top-icon-btn" title="به‌روزرسانی داده" onClick={onSync} disabled={syncing} aria-label="به‌روزرسانی داده">
            <RefreshCw size={18} style={syncing ? { animation: 'spin .8s linear infinite' } : undefined} />
          </button>
          <button className="top-icon-btn" title={theme === 'dark' ? 'حالت روشن' : 'حالت تیره'} onClick={onToggleTheme} aria-label="تغییر حالت روشن و تیره">
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <span className="top-avatar" title="مدیر فروشگاه">م م</span>
        </div>
      </div>
    </header>
  );
}
