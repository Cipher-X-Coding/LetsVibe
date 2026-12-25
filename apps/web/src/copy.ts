/** Holding a finger on a name, a number or a figure copies it. A mouse can select text instead. */
const COPIES = '[data-copy], b, bdi, td, th[scope=row], dd, a[href^="tel:"], .top > :first-child, .search-row > span:first-child > span';
const HOLD = 450;

/** A figure or a number is copied as it would be typed: Latin digits, without marks or the money's name. */
export function typedOut(text: string) {
  const bare = text.trim().replace(/^(سفارش\s*)?#/, '').replace(/\s*(تومان|ریال)$/, '');
  if (!/^[\d۰-۹٠-٩٬٫.,+\-−]+$/.test(bare)) return text.trim();
  return bare.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 0xf)).replace(/[٬,]/g, '').replace(/٫/g, '.').replace(/−/g, '-');
}

function read(element: HTMLElement) {
  // Hidden amounts stay hidden.
  if (element.textContent?.includes('•••')) return '';
  if (element.dataset.copy) return element.dataset.copy;
  // What stands beside a name, such as its store or a count, is not part of it.
  const copy = element.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.muted, .sr-only, small, svg, .count').forEach((e) => e.remove());
  return typedOut((copy.textContent ?? '').replace(/\s+/g, ' '));
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Over plain HTTP there is no clipboard of that kind.
    const box = document.createElement('textarea');
    box.value = text;
    box.readOnly = true;
    box.style.cssText = 'position:fixed;opacity:0';
    (document.querySelector('dialog[open]') ?? document.body).append(box);
    box.select();
    const done = document.execCommand('copy');
    box.remove();
    return done;
  }
}

let shown: ReturnType<typeof setTimeout>;
function say(text: string) {
  clearTimeout(shown);
  document.querySelector('.toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  toast.textContent = text;
  // An open dialog is above everything else, so the message goes inside it.
  (document.querySelector('dialog[open]') ?? document.body).append(toast);
  shown = setTimeout(() => toast.remove(), 2000);
}

export function holdToCopy() {
  let target: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout>;
  let held = false;
  let from = { x: 0, y: 0 };
  const drop = () => {
    clearTimeout(timer);
    target?.classList.remove('held');
    target = null;
    held = false;
  };
  addEventListener('touchstart', (e) => {
    drop();
    const finger = e.touches[0]!;
    from = { x: finger.clientX, y: finger.clientY };
    const at = e.target as Element;
    if (e.touches.length > 1 || at.closest('input, textarea, .chart, .tabbar, .topbar')) return;
    target = at.closest<HTMLElement>(COPIES);
    if (!target) return;
    timer = setTimeout(() => {
      if (!target || !read(target)) return;
      held = true;
      target.classList.add('held');
      navigator.vibrate?.(15);
    }, HOLD);
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    const finger = e.touches[0]!;
    if (Math.hypot(finger.clientX - from.x, finger.clientY - from.y) > 10) drop();
  }, { passive: true });
  // Copied as the finger leaves: a browser allows it only then.
  addEventListener('touchend', (e) => {
    const text = held && target ? read(target) : '';
    drop();
    if (!text) return;
    // Letting go of a long press is not a tap on what is under it.
    e.preventDefault();
    void copyText(text).then((done) => say(done ? `کپی شد: ${text.length > 40 ? `${text.slice(0, 40)}…` : text}` : 'کپی نشد'));
  }, { passive: false });
  addEventListener('touchcancel', drop);
  addEventListener('contextmenu', (e) => { if (target) e.preventDefault(); });
}
