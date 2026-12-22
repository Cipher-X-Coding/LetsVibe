import { useState } from 'react';

export interface Point { label: string; value: number; previousLabel?: string; previous?: number }

const W = 800;
const H = 260;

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

/** Two lines over time. Time runs from right to left, like the rest of the page. */
export function Chart({ points, format }: { points: Point[]; format: (v: number) => string }) {
  const [active, setActive] = useState<number>();
  const values = points.flatMap((p) => [p.value, p.previous ?? 0]);
  const scale = ticks(Math.min(0, ...values), Math.max(0, ...values));
  const min = scale[0]!;
  const max = scale.at(-1)!;
  // Distance from the right edge and from the top, as fractions of the plot.
  const across = (i: number) => (points.length === 1 ? 0.5 : i / (points.length - 1));
  const down = (v: number) => (max - v) / (max - min);
  const x = (i: number) => W * (1 - across(i));
  const y = (v: number) => H * down(v);
  const line = (pick: (p: Point) => number | undefined) =>
    points.map((p, i) => (pick(p) === undefined ? '' : `${x(i)},${y(pick(p)!)}`)).filter(Boolean).join(' ');
  const current = line((p) => p.value);
  const point = active === undefined ? undefined : points[active];
  const labels = Math.min(points.length, 5);

  function move(e: React.PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const fromRight = (box.right - e.clientX) / box.width;
    setActive(Math.min(points.length - 1, Math.max(0, Math.round(fromRight * (points.length - 1)))));
  }

  return (
    <figure className="chart">
      <div className="y-axis" aria-hidden="true">
        {scale.map((v) => <span key={v} style={{ top: `${down(v) * 100}%` }}>{compact(v)}</span>)}
      </div>
      <div className="plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="نمودار روند"
          onPointerMove={move} onPointerDown={move} onPointerLeave={() => setActive(undefined)}>
          {scale.map((v) => <line key={v} className="grid" x1="0" x2={W} y1={y(v)} y2={y(v)} />)}
          {points.length > 1 && <polygon className="area" points={`${W},${y(0)} ${current} 0,${y(0)}`} />}
          <polyline className="previous" points={line((p) => p.previous)} />
          <polyline className="current" points={current} />
          {point && <line className="cursor" x1={x(active!)} x2={x(active!)} y1="0" y2={H} />}
        </svg>
        {(point || points.length === 1) && (
          <i className="dot" style={{ right: `${across(active ?? 0) * 100}%`, top: `${down((point ?? points[0]!).value) * 100}%` }} />
        )}
        {point && (
          <div className={`tooltip ${across(active!) > 0.5 ? 'flip' : ''}`} style={{ right: `${across(active!) * 100}%` }} aria-live="polite">
            <span><i className="key" />{point.label}</span>
            <b>{format(point.value)}</b>
            {point.previous !== undefined && (
              <>
                <span><i className="key previous" />{point.previousLabel}</span>
                <b className="muted">{format(point.previous)}</b>
              </>
            )}
          </div>
        )}
      </div>
      <div className="x-axis">
        {Array.from({ length: labels }, (_, i) => {
          const at = labels === 1 ? 0 : Math.round((i * (points.length - 1)) / (labels - 1));
          return <span key={at}>{points[at]?.label}</span>;
        })}
      </div>
      <figcaption className="legend muted">
        <span><i className="key" />دورهٔ انتخابی</span>
        <span><i className="key previous" />دورهٔ مقایسه</span>
      </figcaption>
    </figure>
  );
}
