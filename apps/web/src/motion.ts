import { type RefObject, useEffect, useRef } from 'react';

/** Loads the reader is waiting for; while there are any, the page says so. */
let waiting = 0;
export async function track(load: Promise<unknown>) {
  const mark = () => document.documentElement.classList.toggle('loading', waiting > 0);
  waiting += 1;
  mark();
  try { await load; } finally {
    waiting -= 1;
    mark();
  }
}

/** How far down a sheet has to be dragged to close it. */
const FAR = 90;

/** On phones a sheet at the bottom follows the finger down, and closes when let go far enough. */
export function useSwipeDown(sheet: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const box = sheet.current;
    if (!open || !box || !matchMedia('(max-width: 860px)').matches) return;
    let from: number | undefined;
    let far = 0;
    let timer = 0;
    const start = (e: TouchEvent) => {
      // A list scrolled away from its top keeps the gesture.
      let scrolled = false;
      for (let el = e.target as Element | null; el; el = el === box ? null : el.parentElement) scrolled ||= el.scrollTop > 0;
      from = scrolled || e.touches.length > 1 ? undefined : e.touches[0]!.clientY;
      far = 0;
    };
    const move = (e: TouchEvent) => {
      if (from === undefined) return;
      far = e.touches[0]!.clientY - from;
      if (far <= 0) { box.style.translate = ''; return; }
      e.preventDefault();
      box.style.transition = 'none';
      box.style.translate = `0 ${far}px`;
    };
    const end = () => {
      if (from === undefined) return;
      from = undefined;
      box.style.transition = 'translate .2s var(--ease)';
      if (far < FAR) { box.style.translate = ''; return; }
      box.style.translate = '0 100%';
      timer = window.setTimeout(() => latest.current(), 180);
    };
    box.addEventListener('touchstart', start, { passive: true });
    box.addEventListener('touchmove', move, { passive: false });
    box.addEventListener('touchend', end);
    box.addEventListener('touchcancel', end);
    return () => {
      clearTimeout(timer);
      box.removeEventListener('touchstart', start);
      box.removeEventListener('touchmove', move);
      box.removeEventListener('touchend', end);
      box.removeEventListener('touchcancel', end);
    };
  }, [sheet, open]);
}
