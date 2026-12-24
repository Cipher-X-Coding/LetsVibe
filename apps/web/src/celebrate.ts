/** The few moments worth more than a fade: a reached goal, a new order, a settled cheque, a picture that travels. */
export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function add(className: string, text = '') {
  const el = document.createElement('div');
  el.className = `${className} no-print`;
  el.setAttribute('aria-hidden', 'true');
  el.textContent = text;
  document.body.appendChild(el);
  return el;
}

const PAPER = ['var(--primary)', '#f59e0b', '#16a34a', '#ec4899', '#06b6d4'];

/** A burst of coloured paper from the middle of an element, gone in a little over a second. */
export function confetti(from: Element) {
  if (still()) return;
  const box = from.getBoundingClientRect();
  const layer = add('confetti');
  layer.style.left = `${box.left + box.width / 2}px`;
  layer.style.top = `${box.top + box.height / 2}px`;
  for (let i = 0; i < 60; i++) {
    const piece = document.createElement('i');
    piece.style.background = PAPER[i % PAPER.length]!;
    layer.appendChild(piece);
    const x = (Math.random() - 0.5) * Math.min(420, innerWidth);
    const up = 60 + Math.random() * 160;
    const turn = (Math.random() - 0.5) * 900;
    // Thrown up fast, then falling and fluttering.
    piece.animate([
      { transform: 'translate(0, 0) rotate(0deg)', opacity: 1, easing: 'cubic-bezier(.15, .8, .35, 1)' },
      { transform: `translate(${x * 0.75}px, ${-up}px) rotate(${turn / 2}deg)`, opacity: 1, offset: 0.4, easing: 'cubic-bezier(.5, 0, .8, .6)' },
      { transform: `translate(${x}px, ${-up + 220}px) rotate(${turn}deg) rotateX(${turn}deg)`, opacity: 0 },
    ], { duration: 1100 + Math.random() * 500, fill: 'forwards' });
  }
  setTimeout(() => layer.remove(), 1700);
}

/** A rubber stamp coming down where something was settled; the row under it gives a little. */
export function stamp(text: string, on: Element, bad = false) {
  const row = on.getBoundingClientRect();
  return () => {
    const mark = add(bad ? 'stamp bad' : 'stamp', text);
    mark.style.left = `${row.left + row.width / 2}px`;
    mark.style.top = `${Math.max(60, Math.min(innerHeight - 60, row.top + row.height / 2))}px`;
    if (!still() && on.isConnected) {
      on.animate([{ translate: '0 0' }, { translate: '0 3px' }, { translate: '0 -1px' }, { translate: '0 0' }], { duration: 220, delay: 170 });
    }
    setTimeout(() => mark.remove(), 1300);
  };
}

/** Moves a copy of a picture from where it was to where it now stands. */
export function fly(src: string, from: DOMRect, to: HTMLElement) {
  const end = to.getBoundingClientRect();
  if (still() || !end.width || end.bottom < 0 || end.top > innerHeight) return;
  const copy = document.createElement('img');
  copy.src = src;
  copy.referrerPolicy = 'no-referrer';
  copy.alt = '';
  copy.className = 'flying';
  Object.assign(copy.style, { left: `${end.left}px`, top: `${end.top}px`, width: `${end.width}px`, height: `${end.height}px` });
  document.body.appendChild(copy);
  to.style.visibility = 'hidden';
  const done = () => { copy.remove(); to.style.visibility = ''; };
  const flight = copy.animate([
    { translate: `${from.left - end.left}px ${from.top - end.top}px`, scale: `${from.width / end.width}` },
    { offset: 0.6, scale: '1.6' },
    { translate: '0 0', scale: '1' },
  ], { duration: 420, easing: 'cubic-bezier(.3, .7, .2, 1)' });
  // Scaling is about the top left corner, so that the start lies exactly on the old picture.
  copy.style.transformOrigin = '0 0';
  flight.onfinish = done;
  flight.oncancel = done;
}

let audio: AudioContext | undefined;
let wanted = false;
try { wanted = localStorage.getItem('sale-sound') === 'on'; } catch { /* storage may be blocked in an iframe */ }

/** Browsers stay silent until the page has been touched. */
const wake = () => {
  if (!wanted) return;
  audio ??= new AudioContext();
  void audio.resume();
};
addEventListener('pointerdown', wake);

export const saleSound = () => wanted;
export function setSaleSound(on: boolean) {
  wanted = on;
  try { localStorage.setItem('sale-sound', on ? 'on' : 'off'); } catch { /* as above */ }
  wake();
  if (on) chime();
}

/** Two small bright notes, like a coin. */
export function chime() {
  if (!wanted || !audio) return;
  [[988, 0], [1319, 0.09]].forEach(([pitch, after]) => {
    const note = audio!.createOscillator();
    const volume = audio!.createGain();
    const at = audio!.currentTime + after!;
    note.type = 'triangle';
    note.frequency.value = pitch!;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.18, at + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
    note.connect(volume).connect(audio!.destination);
    note.start(at);
    note.stop(at + 0.45);
  });
}
