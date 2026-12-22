import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Icon, type IconName } from './icons';

export function Field(props: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const { label, ...input } = props;
  return (
    <label className="field">
      <span>{label}</span>
      <input {...input} />
    </label>
  );
}

/** A form that disables itself while submitting and shows the server's error. */
export function Form({ onSubmit, submit, children }: {
  onSubmit: () => Promise<void>; submit: string; children: ReactNode;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function handle(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={handle}>
      {children}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'لطفاً صبر کنید…' : submit}</button>
    </form>
  );
}

export function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try {
      setData(await load());
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, reload };
}

export function Status({ error, loading }: { error: string; loading: boolean }) {
  if (error) return <p className="error" role="alert">{error}</p>;
  return loading ? <div className="skeleton" role="status"><span className="sr-only">در حال بارگذاری…</span></div> : null;
}

export const Logo = () => (
  <span className="logo">
    <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="var(--primary)" />
      <path d="M7 22l6-7 5 4 7-9" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
    روند
  </span>
);

/** Also colours the title bar of the installed app, to match the page. */
export function applyTheme(theme: string) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'dark' ? '#1a1c22' : '#ffffff');
}

export function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme!);
  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem('theme', next); } catch { /* storage may be blocked in an iframe */ }
    setTheme(next);
  }
  return (
    <button type="button" className="ghost" onClick={toggle}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      {theme === 'dark' ? 'پوستهٔ روشن' : 'پوستهٔ تیره'}
    </button>
  );
}

/** A button that opens a small panel; on phones the panel is a sheet at the bottom of the screen. */
export function Popover({ icon, label, title, className, children }: {
  icon?: IconName; label: ReactNode; title: string; className?: string; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!root.current!.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return (
    <div className={`popover ${className ?? ''}`} ref={root} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <button type="button" className="trigger" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {icon && <Icon name={icon} />}
        <span>{label}</span>
        <Icon name="chevron" size={14} />
      </button>
      {open && <div className="panel" role="dialog" aria-label={title}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

const narrow = matchMedia('(max-width: 720px)');
const watch = (changed: () => void) => {
  narrow.addEventListener('change', changed);
  return () => narrow.removeEventListener('change', changed);
};
/** A phone-sized screen, where wide tables are laid out differently. */
export const useNarrow = () => useSyncExternalStore(watch, () => narrow.matches);

/** A settings block: what it is about on one side, its fields in a card on the other. */
export function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="section">
      <div>
        <h2>{title}</h2>
        <p className="muted">{hint}</p>
      </div>
      <div className="card">{children}</div>
    </section>
  );
}
