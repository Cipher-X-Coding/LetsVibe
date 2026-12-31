import { useState, type ReactNode } from 'react';
import { secret } from './privacy';
import { useNarrow } from './ui';

export interface Point {
  label: string;
  /** What fits under one column. */
  short: string;
  value: number; previousLabel?: string; previous?: number;
}

const compact = (v: number) => v.toLocaleString('fa-IR', { notation: 'compact', maximumFractionDigits: 1 });

/** A round step such as 1, 2 or 5 times a power of ten, giving about four grid lines. */
function ticks(min: number, max: number): number[] {
  const rough = (max - min || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!;
  const first = Math.floor(min / step);
  const last = Math.max(first + 1, Math.ceil(max / step));
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

/** A column for every step of time, the compared one behind it. Time runs from right to left, like the rest of the page. */
export function Chart({ points, format, money, details }: {
  points: Point[]; format: (v: number) => string; money?: boolean; details?: (index: number) => ReactNode;
}) {
  // A chart of money keeps its shape when amounts are hidden, and loses its numbers.
  const figure = (v: number) => (money ? secret(compact(v)) : compact(v));
  const [active, setActive] = useState<number>();
  const narrow = useNarrow();
  const values = points.flatMap((p) => [p.value, p.previous ?? 0]);
  const scale = ticks(Math.min(0, ...values), Math.max(0, ...values));
  const min = scale[0]!;
  const max = scale.at(-1)!;
  /** Distance from the top, as a fraction of the plot. */
  const down = (v: number) => (max - v) / (max - min);
  // A column grows from the zero line; a loss hangs below it.
  const column = (v: number) => ({ top: `${down(Math.max(v, 0)) * 100}%`, height: `${(Math.abs(v) / (max - min)) * 100}%` });
  const point = active === undefined ? undefined : points[active];
  // Every column is named when there is room, otherwise every second, third …
  const long = points.filter((p) => p.short.length > 3).length > points.length / 2;
  const every = Math.ceil(points.length / (narrow ? (long ? 5 : 10) : 31));
  const valued = points.length <= (narrow ? 7 : 14);
  const across = active === undefined ? 0 : (active + 0.5) / points.length;

  function move(e: React.PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const across = rtl ? (box.right - e.clientX) / box.width : (e.clientX - box.left) / box.width;
    setActive(Math.min(points.length - 1, Math.max(0, Math.floor(across * points.length))));
  }

  return (
    <figure className={points.length > 45 ? 'chart dense' : 'chart'}>
      <div className="y-axis" aria-hidden="true">
        {scale.map((v) => <span key={v} style={{ top: `${down(v) * 100}%` }}>{figure(v)}</span>)}
      </div>
      <div className="plot">
        {scale.map((v) => <i key={v} className="grid" style={{ top: `${down(v) * 100}%` }} />)}
        <div className={point ? 'bars picking' : 'bars'} role="img" aria-label="نمودار ستونی روند"
          onPointerMove={move} onPointerDown={move} onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(undefined)}>
          {points.map((p, i) => (
            <div className={i === active ? 'slot on' : 'slot'} key={i} style={{ '--at': i / points.length } as React.CSSProperties}>
              {p.previous !== undefined && <i className="bar previous" style={column(p.previous)} />}
              <i className={p.value < 0 ? 'bar current loss' : 'bar current'} style={column(p.value)}>
                {valued && p.value !== 0 && <span>{narrow ? figure(p.value).split(/\s/)[0] : figure(p.value)}</span>}
              </i>
            </div>
          ))}
        </div>
        {values.every((v) => v === 0) && <p className="nothing muted">در این بازه فروشی ثبت نشده است.</p>}
        {point && (
          <div className={`tooltip ${across > 0.5 ? 'flip' : ''} ${details ? 'has-details' : ''}`} style={{ right: `${across * 100}%` }} aria-live="polite">
            <span><i className="key" />{point.label}</span>
            <b>{format(point.value)}</b>
            {point.previous !== undefined && (
              <>
                <span><i className="key previous" />{point.previousLabel}</span>
                <b className="muted">{format(point.previous)}</b>
              </>
            )}
            {details && <div className="tooltip-details">{details(active!)}</div>}
          </div>
        )}
      </div>
      <div className="x-axis" aria-hidden="true">
        {points.map((p, i) => <span key={i} className={i === active ? 'on' : undefined}>{i % every === 0 && <b>{p.short}</b>}</span>)}
      </div>
      <figcaption className="legend muted">
        <span><i className="key" />دورهٔ انتخابی</span>
        <span><i className="key previous" />دورهٔ مقایسه</span>
      </figcaption>
    </figure>
  );
}

/** Daily values without today's, which is still filling and would look like a fall. */
export function whole<T>(days: T[], to: string): T[] {
  return to >= new Date().toLocaleDateString('en-CA') ? days.slice(0, -1) : days;
}

/** The shape of a figure over the period, small enough to sit in its card. Time runs from right to left. */
export function Spark({ values }: { values: number[] }) {
  if (values.length < 3 || values.every((v) => v === 0)) return null;
  const min = Math.min(0, ...values);
  const span = Math.max(0, ...values) - min || 1;
  const at = values.map((v, i) => `${100 - (i / (values.length - 1)) * 100},${22 - ((v - min) / span) * 20}`);
  const points = at.join(' ');
  return (
    <svg className="spark no-print" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} />
      {/* A line of no length with round ends: a dot that stays round however the picture is stretched. */}
      <path d={`M${at.at(-1)!.replace(',', ' ')}h0`} />
    </svg>
  );
}
