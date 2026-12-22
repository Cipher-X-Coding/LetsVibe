import '@fontsource-variable/vazirmatn';
import './styles.css';
import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { api, ApiError, type Me, type Section } from './api';
import { Account } from './pages/Account';
import { Auth } from './pages/Auth';
import { BreakdownPage } from './pages/Breakdown';
import { Dashboard } from './pages/Dashboard';
import { Invite } from './pages/Invite';
import { Members } from './pages/Members';
import { Reset } from './pages/Reset';
import { ServerPage } from './pages/Server';
import { Stores } from './pages/Stores';
import { SummaryPage } from './pages/Summary';
import { TimePage } from './pages/Time';
import { Logo, ThemeToggle } from './ui';

let saved: string | null = null;
try { saved = localStorage.getItem('theme'); } catch { /* storage may be blocked in an iframe */ }
document.documentElement.dataset.theme =
  saved ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

function App() {
  const [me, setMe] = useState<Me | null>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const location = useLocation();
  const navigate = useNavigate();

  const reload = useCallback(async () => {
    try {
      setMe(await api<Me>('auth/me'));
      setError('');
    } catch (e) {
      if ((e as ApiError).status === 401) setMe(null);
      else setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  if (location.pathname === '/reset') return <Reset token={location.hash.slice(1)} />;
  if (error) return <main className="auth"><p className="error">{error}</p></main>;
  if (me === undefined) return <main className="auth"><p className="muted">در حال بارگذاری…</p></main>;
  if (location.pathname === '/invite') {
    return <Invite token={location.hash.slice(1)} signedIn={!!me} onDone={reload}
      onAccepted={async (id) => { await reload(); setSelected(id); navigate('/stores'); }} />;
  }
  if (!me) return <Auth onDone={reload} />;

  const workspace = me.workspaces.find((w) => w.id === selected) ?? me.workspaces[0]!;
  const can = (section: Section) => workspace.role === 'owner' || workspace.sections.includes(section);
  const dashboard = can('overview');
  const home = dashboard ? '/' : can('breakdown') ? '/breakdown' : can('time') ? '/time' : '/stores';
  return (
    <div className="shell">
      <aside>
        <Logo />
        <label className="field">
          <span>فضای کاری</span>
          <select value={workspace.id} onChange={(e) => setSelected(e.target.value)}>
            {me.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <nav>
          {dashboard && <NavLink to="/" end>داشبورد</NavLink>}
          {can('breakdown') && <NavLink to="/breakdown">تفکیک فروش</NavLink>}
          {can('time') && <NavLink to="/time">تحلیل زمانی</NavLink>}
          <NavLink to="/stores">فروشگاه‌ها</NavLink>
          {workspace.role === 'owner' && <NavLink to="/members">کاربران و دسترسی‌ها</NavLink>}
          {me.isAdmin && <NavLink to="/server">پشتیبان‌ها</NavLink>}
          {!me.authDisabled && <NavLink to="/account">حساب من</NavLink>}
        </nav>
        <div className="bottom">
          <ThemeToggle />
          {!me.authDisabled && (
            <button type="button" className="ghost" onClick={async () => {
              await api('auth/logout', 'POST');
              setSelected('');
              setMe(null);
            }}>خروج</button>
          )}
        </div>
      </aside>
      <main key={workspace.id}>
        <Routes>
          {dashboard && <Route path="/" element={<Dashboard workspace={workspace} />} />}
          {can('breakdown') && <Route path="/breakdown" element={<BreakdownPage workspace={workspace} />} />}
          {can('export') && can('overview') && <Route path="/summary" element={<SummaryPage workspace={workspace} />} />}
          {can('time') && <Route path="/time" element={<TimePage workspace={workspace} />} />}
          <Route path="/stores" element={<Stores workspace={workspace} />} />
          {workspace.role === 'owner' && <Route path="/members" element={<Members workspace={workspace} authDisabled={me.authDisabled} isAdmin={me.isAdmin} />} />}
          {me.isAdmin && <Route path="/server" element={<ServerPage />} />}
          {!me.authDisabled && <Route path="/account" element={<Account me={me} reload={reload} />} />}
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>,
);
