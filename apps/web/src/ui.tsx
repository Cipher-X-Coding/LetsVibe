import { type FormEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { Icon, type IconName } from './icons';
import { track, useSwipeDown } from './motion';
import { toast } from './toast';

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
export function Form({ onSubmit, submit, saved, children }: {
  onSubmit: () => Promise<void>; submit: string; saved?: string; children: ReactNode;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function handle(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit();
      if (saved) toast(saved);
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
  // An answer to an earlier question never overwrites a later one.
  const asked = useRef(0);
  const reload = useCallback(async () => {
    const own = ++asked.current;
    try {
      const found = await load();
      if (own !== asked.current) return;
      setData(found);
      setError('');
    } catch (err) {
      if (own === asked.current) setError((err as Error).message);
    }
  }, [load]);
  // Only a first load or a new choice is waited for; the quiet refreshes are not.
  useEffect(() => { void track(reload()); }, [reload]);
  return { data, error, reload };
}

/** The outline of what is coming, so the page does not jump when it arrives. */
export type Shape = 'figures' | 'list' | 'table' | 'bank';

const bones = (count: number, className: string) => Array.from({ length: count }, (_, i) => <i className={className} key={i} />);

export function Status({ error, loading, shape = 'list' }: { error: string; loading: boolean; shape?: Shape }) {
  if (error) return <p className="error" role="alert">{error}</p>;
  return loading ? (
    <div className={`skeleton ${shape}`} role="status">
      <span className="sr-only">در حال بارگذاری…</span>
      {shape === 'figures' && <div className="card tiles">{bones(4, 'bone tile')}</div>}
      {shape === 'bank' && <i className="bone bank" />}
      <div className="card">{shape === 'table' ? bones(7, 'bone line-bone') : bones(shape === 'list' ? 5 : 3, 'bone entry')}</div>
    </div>
  ) : null;
}

/** The line of the logo, drawing itself while something is awaited. */
export const Loader = () => (
  <div className="loader" role="status">
    <svg viewBox="0 0 32 32" width="72" height="72" aria-hidden="true">
      <path className="track" d="M7 22l6-7 5 4 7-9" />
      <path className="ink" pathLength={1} d="M7 22l6-7 5 4 7-9" />
    </svg>
    <span className="muted">در حال بارگذاری…</span>
  </div>
);

export const Logo = () => (
  <span className="logo">
    <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="var(--primary)" />
      <path className="mark" pathLength={1} d="M7 22l6-7 5 4 7-9" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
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
    const change = () => {
      applyTheme(next);
      flushSync(() => setTheme(next));
    };
    // One colour scheme fades into the other, where the browser can do it.
    if (document.startViewTransition) document.startViewTransition(change);
    else change();
    try { localStorage.setItem('theme', next); } catch { /* storage may be blocked in an iframe */ }
  }
  return (
    <button type="button" className="ghost" title={theme === 'dark' ? 'پوستهٔ روشن' : 'پوستهٔ تیره'} onClick={toggle}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      <span>{theme === 'dark' ? 'پوستهٔ روشن' : 'پوستهٔ تیره'}</span>
    </button>
  );
}

const EXIT = 140;

/** The one dropdown of the app: a button that opens a panel; on phones the panel is a sheet at the bottom. */
export function Popover({ icon, label, name, title, className, children }: {
  icon?: IconName; label: ReactNode; name?: string; title: string; className?: string; children: (close: () => void) => ReactNode;
}) {
  const [state, setState] = useState<'closed' | 'open' | 'closing'>('closed');
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const open = state === 'open';
  const close = useCallback(() => setState((s) => (s === 'open' ? 'closing' : s)), []);
  // The keyboard goes back to the button it came from.
  const dismiss = () => { close(); root.current?.querySelector<HTMLElement>('.trigger')?.focus(); };

  useEffect(() => {
    if (state !== 'closing') return;
    const timer = setTimeout(() => setState('closed'), EXIT);
    return () => clearTimeout(timer);
  }, [state]);

  useLayoutEffect(() => {
    const box = panel.current;
    if (!open || !box) return;
    // Near an edge of the screen the panel opens towards the other side.
    const { left, right } = box.getBoundingClientRect();
    if (left < 8 || right > document.documentElement.clientWidth - 8) box.classList.add('mirrored');
    (box.querySelector<HTMLElement>('[aria-pressed=true]') ?? box.querySelector<HTMLElement>('.option, a'))?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!root.current!.contains(e.target as Node)) close(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, close]);

  useSwipeDown(panel, open, close);

  // Android's back button closes the sheet instead of leaving the page.
  useEffect(() => {
    const Watcher = (window as { CloseWatcher?: new () => { onclose: () => void; destroy: () => void } }).CloseWatcher;
    if (!open || !Watcher) return;
    const watcher = new Watcher();
    watcher.onclose = close;
    return () => watcher.destroy();
  }, [open, close]);

  function keys(e: React.KeyboardEvent) {
    if (state === 'closed') return;
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); return dismiss(); }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || !(e.target as HTMLElement).matches('.option, .trigger, a')) return;
    const items = [...panel.current!.querySelectorAll<HTMLElement>('.option:not(:disabled), a')];
    e.preventDefault();
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
  }

  return (
    <div className={`popover ${className ?? ''}`} ref={root} onKeyDown={keys}>
      <button type="button" className="trigger" aria-haspopup="dialog" aria-expanded={open} aria-label={name}
        onClick={() => (open ? close() : setState('open'))}>
        {icon && <Icon name={icon} />}
        <span>{label}</span>
        <Icon name="chevron" size={14} />
      </button>
      {state !== 'closed' && (
        <>
          <div className={`scrim ${state}`} aria-hidden="true" onClick={close} />
          <div className={`panel ${state}`} role="dialog" aria-label={title} ref={panel}>
            <span className="panel-title">{title}</span>
            {children(dismiss)}
          </div>
        </>
      )}
    </div>
  );
}

/** An explanation kept behind a small question mark, so pages show figures and not prose. */
export function Help({ children }: { children: ReactNode }) {
  return (
    <Popover className="help no-print" title="راهنما" name="راهنما" label="؟">
      {() => <div className="about">{children}</div>}
    </Popover>
  );
}

/** A row of a dropdown; the chosen one is ticked. */
export function Option({ chosen, onClick, children }: { chosen: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="option" aria-pressed={chosen} onClick={onClick}>
      <span>{children}</span>{chosen && <Icon name="check" size={16} />}
    </button>
  );
}

export function Select<T extends string | number>({ label, value, options, onChange, prefix, icon, className }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void;
  prefix?: string; icon?: IconName; className?: string;
}) {
  const current = options.find(([v]) => v === value)?.[1] ?? '';
  return (
    <Popover icon={icon} title={label} name={`${label}: ${current}`} label={`${prefix ?? ''}${current}`} className={`select ${className ?? ''}`}>
      {(close) => (
        <div className="options">
          {options.map(([v, text]) => (
            <Option key={v} chosen={v === value} onClick={() => { close(); if (v !== value) onChange(v); }}>{text}</Option>
          ))}
        </div>
      )}
    </Popover>
  );
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A figure that runs to its new value instead of jumping. */
export function Counting({ value, format }: { value: number; format: (v: number) => string }) {
  const [shown, setShown] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    const from = last.current;
    let frame = 0;
    let start = 0;
    const tick = (time: number) => {
      start ||= time;
      const t = still() ? 1 : Math.min(1, (time - start) / 600);
      const next = t === 1 ? value : from + (value - from) * (1 - (1 - t) ** 3);
      last.current = next;
      setShown(t === 1 || !Number.isInteger(value) ? next : Math.round(next));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{format(shown)}</>;
}

/** Choices side by side, with a highlight that slides to the chosen one. */
export function Glide({ as: Tag = 'div', className = '', children, ...rest }: React.HTMLAttributes<HTMLElement> & { as?: 'div' | 'nav' }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = root.current!;
    const place = () => {
      const on = box.querySelector<HTMLElement>(':scope > [aria-pressed=true], :scope > .active');
      box.classList.toggle('glides', !!on?.offsetWidth);
      if (!on) return;
      for (const [name, v] of [['x', on.offsetLeft], ['y', on.offsetTop], ['w', on.offsetWidth], ['h', on.offsetHeight]] as const) {
        box.style.setProperty(`--${name}`, `${v}px`);
      }
    };
    place();
    const watcher = new ResizeObserver(place);
    watcher.observe(box);
    return () => watcher.disconnect();
  });
  return <Tag ref={root as React.Ref<HTMLDivElement>} className={`glide ${className}`} {...rest}>{children}</Tag>;
}

const narrow = matchMedia('(max-width: 860px)');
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

/** A button that opens a form over the page, from the bottom on phones; saving or dragging it down closes it. */
export function Sheet({ label, title, children }: { label: string; title: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { if (open) dialog.current!.showModal(); }, [open]);
  const close = useCallback(() => setOpen(false), []);
  useSwipeDown(dialog, open, close);
  return (
    <>
      <button type="button" className="primary opener no-print" onClick={() => setOpen(true)}>+ {label}</button>
      {open && (
        <dialog ref={dialog} className="sheet-form" aria-label={title} onClose={close}
          onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div>
            <div className="sheet-head"><h2>{title}</h2><button type="button" className="ghost" onClick={close}>بستن</button></div>
            {children(close)}
          </div>
        </dialog>
      )}
    </>
  );
}
