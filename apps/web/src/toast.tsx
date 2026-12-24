import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';

/** How long a message stays; a removal can be taken back until it goes. */
const STAY = 6000;

interface Note { id: number; text: string; undo?: () => void; failed?: boolean }
let notes: Note[] = [];
let next = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const tell = () => listeners.forEach((listener) => listener());
const drop = (id: number) => { notes = notes.filter((n) => n.id !== id); tell(); };

function Toasts() {
  const list = useSyncExternalStore(subscribe, () => notes);
  return (
    <div className="snacks no-print" role="status">
      {list.map((n) => (
        <div className={`snack ${n.failed ? 'failed' : ''} ${n.undo ? 'timed' : ''}`} key={n.id}>
          {!n.failed && !n.undo && (
            <svg className="done-mark" viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><path pathLength={1} d="M7 22l6-7 5 4 7-9" /></svg>
          )}
          <span>{n.text}</span>
          {n.undo && <button type="button" onClick={() => { n.undo!(); drop(n.id); }}>برگرداندن</button>}
        </div>
      ))}
    </div>
  );
}
let mounted = false;
function show(note: Omit<Note, 'id'>, stay: number) {
  if (!mounted) {
    mounted = true;
    createRoot(document.body.appendChild(document.createElement('div'))).render(<Toasts />);
  }
  const id = ++next;
  notes = [...notes.slice(-2), { ...note, id }];
  tell();
  setTimeout(() => drop(id), stay);
}

export const toast = (text: string, failed?: boolean) => show({ text, failed }, failed ? STAY : 2500);

/** What is waiting to be removed, so lists can already leave it out. */
let gone = new Set<string>();
/** Removals not yet sent; leaving the app sends them. */
const unsent = new Set<() => void>();
window.addEventListener('pagehide', () => [...unsent].forEach((send) => send()));

/** Takes a row away at once but removes it only after a while, in which it can be taken back. */
export function removeLater(key: string, text: string, remove: () => Promise<unknown>, done: () => Promise<unknown>) {
  const forget = () => { gone = new Set([...gone].filter((k) => k !== key)); tell(); };
  const send = () => {
    clearTimeout(timer);
    unsent.delete(send);
    void remove().then(done).catch((e: Error) => toast(e.message, true)).finally(forget);
  };
  const timer = window.setTimeout(send, STAY);
  unsent.add(send);
  gone = new Set([...gone, key]);
  show({ text, undo: () => { clearTimeout(timer); unsent.delete(send); forget(); } }, STAY);
}

export const useRemoved = () => useSyncExternalStore(subscribe, () => gone);
