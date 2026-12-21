import { useState } from 'react';
import {
  BarChart3, TrendingUp, Package, Users, ShoppingBag, LayoutGrid, Globe, Gauge,
  FileText, Plug, Sun, Moon, ChevronLeft, X, type LucideIcon,
} from 'lucide-react';
import type { View } from './TopNav';

interface Props {
  view: View;
  setView: (v: View) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const TABS: { id: View; label: string; icon: LucideIcon }[] = [
  { id: 'overview', label: 'نمای کلی', icon: BarChart3 },
  { id: 'sales', label: 'فروش', icon: TrendingUp },
  { id: 'products', label: 'کالاها', icon: Package },
  { id: 'customers', label: 'مشتری‌ها', icon: Users },
  { id: 'orders', label: 'سفارش‌ها', icon: ShoppingBag },
];

const MORE: { id: View; label: string; desc: string; icon: LucideIcon }[] = [
  { id: 'global', label: 'گزارش‌های جهانی', desc: 'صورت‌های مالی، موجودی، CLV و کوهورت', icon: Globe },
  { id: 'control', label: 'اتاق کنترل', desc: 'هدف ماه، هشدارها، سود واقعی و تطبیق درگاه', icon: Gauge },
  { id: 'report', label: 'خلاصه و چاپ', desc: 'گزارش قابل چاپ و همه خروجی‌ها', icon: FileText },
  { id: 'connect', label: 'اتصال فروشگاه', desc: 'اتصال ووکامرس و ورود با CSV', icon: Plug },
];

export default function MobileNav({ view, setView, theme, onToggleTheme }: Props) {
  const [open, setOpen] = useState(false);
  const moreActive = MORE.some((m) => m.id === view);

  const go = (v: View) => {
    setView(v);
    setOpen(false);
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <nav className="mobile-nav" aria-label="ناوبری موبایل">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.id} className={`mnav-btn ${view === t.id ? 'active' : ''}`} onClick={() => go(t.id)} aria-current={view === t.id ? 'page' : undefined}>
              <Icon size={22} strokeWidth={view === t.id ? 2.4 : 1.9} />
              <span>{t.label}</span>
            </button>
          );
        })}
        <button className={`mnav-btn ${moreActive ? 'active' : ''}`} onClick={() => setOpen(true)} aria-haspopup="dialog">
          <LayoutGrid size={22} strokeWidth={moreActive ? 2.4 : 1.9} />
          <span>بیشتر</span>
        </button>
      </nav>

      {open && (
        <div className="mobile-sheet-root">
          <div className="mobile-sheet-backdrop" onClick={() => setOpen(false)} />
          <div className="mobile-sheet" role="dialog" aria-modal="true" aria-label="منوی بیشتر">
            <div className="msheet-handle" />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <b style={{ fontSize: 17 }}>بیشتر</b>
              <button className="top-icon-btn" onClick={() => setOpen(false)} aria-label="بستن منو"><X size={18} /></button>
            </div>
            {MORE.map((m) => {
              const Icon = m.icon;
              return (
                <button key={m.id} className="msheet-row" onClick={() => go(m.id)}>
                  <span className="msheet-icon"><Icon size={19} /></span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontWeight: 700, fontSize: 15 }}>{m.label}</span>
                    <span className="muted-text" style={{ display: 'block', fontSize: 12 }}>{m.desc}</span>
                  </span>
                  <ChevronLeft size={17} style={{ color: 'var(--ink-4)', flexShrink: 0 }} />
                </button>
              );
            })}
            <button className="msheet-row" onClick={() => { onToggleTheme(); }}>
              <span className="msheet-icon">{theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 700, fontSize: 15 }}>{theme === 'dark' ? 'حالت روشن' : 'حالت تیره'}</span>
                <span className="muted-text" style={{ display: 'block', fontSize: 12 }}>تغییر ظاهر برنامه</span>
              </span>
              <ChevronLeft size={17} style={{ color: 'var(--ink-4)', flexShrink: 0 }} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
