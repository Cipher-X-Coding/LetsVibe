import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';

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
  return loading ? <p className="muted">در حال بارگذاری…</p> : null;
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

export function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme!);
  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch { /* storage may be blocked in an iframe */ }
    setTheme(next);
  }
  return (
    <button type="button" className="ghost" onClick={toggle}>
      {theme === 'dark' ? 'پوستهٔ روشن' : 'پوستهٔ تیره'}
    </button>
  );
}
