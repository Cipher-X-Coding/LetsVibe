import { useRef, useSyncExternalStore } from 'react';
import { Icon } from './icons';

interface InstallOffer extends Event { prompt(): Promise<unknown> }

// Apple's browsers never offer to install; the person has to do it from the share menu.
const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

let offer: InstallOffer | undefined;
let installed = standalone;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const way = () => (installed ? '' : offer ? 'prompt' : apple ? 'manual' : '');

// The browser may offer before React is on screen, so listen as soon as this file loads.
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e as InstallOffer; changed(); });
addEventListener('appinstalled', () => { installed = true; offer = undefined; changed(); });

/** Shown only while the app can be installed and is not yet. */
export function InstallButton() {
  const how = useSyncExternalStore(subscribe, way);
  const help = useRef<HTMLDialogElement>(null);
  if (!how) return null;
  async function install() {
    if (!offer) return help.current?.showModal();
    const current = offer;
    await current.prompt();
    // An offer works once; the browser sends a new one if it was turned down.
    if (offer === current) offer = undefined;
    changed();
  }
  return (
    <>
      <button type="button" className="ghost install" title="نصب برنامه" onClick={() => void install()}><Icon name="download" /><span>نصب برنامه</span></button>
      {how === 'manual' && (
        <dialog ref={help} className="card">
          <p><b>نصب روند روی آیفون و آیپد</b></p>
          <ol>
            <li>دکمهٔ «اشتراک‌گذاری» مرورگر را بزنید.</li>
            <li>«Add to Home Screen» (افزودن به صفحهٔ اصلی) را انتخاب کنید.</li>
            <li>«Add» را بزنید.</li>
          </ol>
          <form method="dialog"><button className="primary">متوجه شدم</button></form>
        </dialog>
      )}
    </>
  );
}
