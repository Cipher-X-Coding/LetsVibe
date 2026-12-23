import { useSyncExternalStore } from 'react';

/** Amounts of money written as dots, for when others can see the screen. Kept on this device only. */
let hidden = false;
try { hidden = localStorage.getItem('private') === '1'; } catch { /* storage may be blocked in an iframe */ }
const listeners = new Set<() => void>();
const mark = () => document.documentElement.toggleAttribute('data-private', hidden);
mark();

/** Every formatter of money passes its text through here. */
export const secret = (text: string) => (hidden ? '•••' : text);

export function togglePrivacy() {
  hidden = !hidden;
  try { localStorage.setItem('private', hidden ? '1' : '0'); } catch { /* as above */ }
  mark();
  listeners.forEach((changed) => changed());
}

/** Called at the top of the app, so that everything below is written again. */
export const usePrivacy = () => useSyncExternalStore((changed) => {
  listeners.add(changed);
  return () => listeners.delete(changed);
}, () => hidden);
