import { type CSSProperties, type PointerEvent, useRef } from 'react';
import { jalaliText } from './DatePicker';

/** How far the card leans, in degrees, with the finger or the pointer at its edge. */
const LEAN = 9;

/** The cash held, drawn as the bank card it would sit on. It leans towards the finger and catches the light. */
export function BankCard({ balance, money, negative, holder, since, hue }: {
  balance: string; money: string; negative: boolean; holder: string; since: string; hue: number;
}) {
  const card = useRef<HTMLDivElement>(null);
  const lean = (e: PointerEvent) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const box = card.current!;
    const { left, top, width, height } = box.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - left) / width));
    const y = Math.min(1, Math.max(0, (e.clientY - top) / height));
    box.classList.add('held');
    box.style.setProperty('--ry', `${(x - .5) * 2 * LEAN}deg`);
    box.style.setProperty('--rx', `${(.5 - y) * 2 * LEAN}deg`);
    box.style.setProperty('--x', `${x * 100}%`);
    box.style.setProperty('--y', `${y * 100}%`);
  };
  const rest = () => {
    card.current!.classList.remove('held');
    for (const name of ['--rx', '--ry', '--x', '--y']) card.current!.style.removeProperty(name);
  };
  return (
    <div className="bankcard" ref={card} style={{ '--hue': hue } as CSSProperties}
      onPointerDown={lean} onPointerMove={lean} onPointerUp={rest} onPointerLeave={rest} onPointerCancel={rest}>
      <div className="bank">
        <span className="brand">
          <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 23l7-8 6 5 9-11" /></svg>
          روند
        </span>
        <span>کارت نقدینگی</span>
      </div>
      <div className="hardware" aria-hidden="true">
        <svg className="chip" viewBox="0 0 44 34">
          <rect x="1" y="1" width="42" height="32" rx="6" />
          <path d="M1 12h13M1 22h13M30 12h13M30 22h13M14 1v7a4 4 0 004 4h8a4 4 0 004-4V1M14 33v-7a4 4 0 014-4h8a4 4 0 014 4v7M18 12a4 4 0 00-4 4v2a4 4 0 004 4M26 12a4 4 0 014 4v2a4 4 0 01-4 4" />
        </svg>
        <svg className="waves" viewBox="0 0 24 24"><path d="M6 8.5a6 6 0 010 7M10 6a10 10 0 010 12M14 3.5a14 14 0 010 17" /></svg>
      </div>
      <div className="balance">
        <span>موجودی نقدی</span>
        <b className={negative ? 'negative' : ''}><bdi>{balance}</bdi> <small>{money}</small></b>
      </div>
      <div className="digits" dir="ltr" aria-hidden="true"><i>••••</i><i>••••</i><i>••••</i><i>••••</i></div>
      <div className="bank">
        <span className="holder">{holder}</span>
        <span className="since"><small>از</small> {jalaliText(since).split(' ').slice(1).join(' ')}</span>
      </div>
    </div>
  );
}
