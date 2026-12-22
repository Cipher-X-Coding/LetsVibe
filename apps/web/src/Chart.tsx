import { useState } from 'react';

export interface Point { label: string; value: number; previousLabel?: string; previous?: number }

const W = 800;
const H = 260;
const PAD = { top: 12, bottom: 12, side: 8 };

/** Two lines over time. Time runs from right to left, like the rest of the page. */
export function Chart({ points, format }: { points: Point[]; format: (v: number) => string }) {
  const [active, setActive] = useState<number>();
  const values = points.flatMap((p) => [p.value, p.previous ?? 0]);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const x = (i: number) => (points.length === 1 ? W / 2 : W - PAD.side - (i * (W - 2 * PAD.side)) / (points.length - 1));
  const y = (v: number) => PAD.top + ((max - v) / span) * (H - PAD.top - PAD.bottom);
  const line = (pick: (p: Point) => number | undefined) =>
    points.map((p, i) => (pick(p) === undefined ? '' : `${x(i)},${y(pick(p)!)}`)).filter(Boolean).join(' ');
  const point = active === undefined ? undefined : points[active];

  function move(e: React.PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const fromRight = (box.right - e.clientX) / box.width;
    setActive(Math.min(points.length - 1, Math.max(0, Math.round(fromRight * (points.length - 1)))));
  }

  return (
    <figure className="chart">
      <div className="legend muted">
        <span><i className="current" />دورهٔ انتخابی</span>
        <span><i className="previous" />دورهٔ مقایسه</span>
        <span className="max">بیشینه: {format(max)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="نمودار روند"
        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setActive(undefined)}>
        {[max, (max + min) / 2, 0].map((v, i) => <line key={i} className="grid" x1="0" x2={W} y1={y(v)} y2={y(v)} />)}
        <polyline className="previous" points={line((p) => p.previous)} />
        <polyline className="current" points={line((p) => p.value)} />
        {points.length === 1 && <circle className="dot" cx={x(0)} cy={y(points[0]!.value)} r="4" />}
        {point && <line className="cursor" x1={x(active!)} x2={x(active!)} y1="0" y2={H} />}
      </svg>
      <div className="row muted axis"><span>{points[0]?.label}</span><span>{points.at(-1)?.label}</span></div>
      <figcaption aria-live="polite">
        {point ? (
          <>
            <b>{point.label}: {format(point.value)}</b>
            {point.previous !== undefined && <span className="muted"> · {point.previousLabel}: {format(point.previous)}</span>}
          </>
        ) : <span className="muted">برای دیدن مقدار، روی نمودار بروید.</span>}
      </figcaption>
    </figure>
  );
}
