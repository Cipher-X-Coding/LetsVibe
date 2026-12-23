import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

/** The figures on the screen; each says how to fetch itself again. */
export const refreshers = new Set<() => Promise<unknown>>();

/** How far the finger travels before letting go reloads; the mark moves half as far. */
const ENOUGH = 130;

/** Dragging the top of a page down fetches its figures again, without reloading the app. */
export function PullToRefresh() {
  const [pulled, setPulled] = useState(0);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  useEffect(() => {
    let from: { x: number; y: number } | undefined;
    let far = 0;
    const move = (distance: number) => { far = distance; setPulled(distance); };
    /** A sheet, a dialog or a list that is itself scrolled keeps the gesture. */
    const taken = (target: Element) => {
      if (target.closest('dialog, .panel, .scrim, .tabbar')) return true;
      for (let e: Element | null = target; e && e !== document.body; e = e.parentElement) if (e.scrollTop > 0) return true;
      return false;
    };
    const start = (e: TouchEvent) => {
      const finger = e.touches[0]!;
      from = !working.current && e.touches.length === 1 && window.scrollY <= 0 && !taken(e.target as Element)
        ? { x: finger.clientX, y: finger.clientY } : undefined;
    };
    const drag = (e: TouchEvent) => {
      if (!from) return;
      const dx = e.touches[0]!.clientX - from.x;
      const dy = e.touches[0]!.clientY - from.y;
      // Sideways, as over a chart or a wide table, is not a pull.
      if (e.touches.length > 1 || (far === 0 && Math.abs(dx) > Math.abs(dy))) { from = undefined; move(0); return; }
      move(Math.max(0, Math.min(ENOUGH * 1.3, dy)));
    };
    const end = async (e: TouchEvent) => {
      const reload = e.type === 'touchend' && !!from && far >= ENOUGH && refreshers.size > 0;
      from = undefined;
      move(0);
      if (!reload) return;
      working.current = true;
      setBusy(true);
      // Shown long enough to be seen, however fast the answer is.
      await Promise.all([...[...refreshers].map((again) => again()), new Promise((done) => setTimeout(done, 500))]);
      working.current = false;
      setBusy(false);
    };
    addEventListener('touchstart', start, { passive: true });
    addEventListener('touchmove', drag, { passive: true });
    addEventListener('touchend', end);
    addEventListener('touchcancel', end);
    return () => {
      removeEventListener('touchstart', start);
      removeEventListener('touchmove', drag);
      removeEventListener('touchend', end);
      removeEventListener('touchcancel', end);
    };
  }, []);

  if (!busy && pulled < 10) return null;
  const ready = pulled >= ENOUGH;
  return (
    <div className={`pull no-print${busy ? ' busy' : ''}${ready ? ' ready' : ''}`} role="status"
      style={{ '--pulled': `${busy ? ENOUGH / 2 : pulled / 2}px`, '--turn': `${pulled * 2}deg` } as React.CSSProperties}>
      <Icon name="refresh" />
      <span className="sr-only">{busy ? 'در حال تازه‌سازی…' : 'برای تازه‌سازی رها کنید'}</span>
    </div>
  );
}
