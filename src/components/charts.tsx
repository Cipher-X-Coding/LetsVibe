import { useMemo, useRef, useState } from 'react';
import { compactToman, num, toFa } from '../lib/format';
import type { TimePoint } from '../lib/analytics';

/* جهت نمودار: راست‌به‌چپ — قدیمی‌ترین در راست، جدیدترین در چپ */
const W = 720;
const H = 260;
const PAD = { top: 16, right: 14, bottom: 26, left: 14 };

function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length < 2) return '';
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

export function AreaChart({
  points,
  compare,
  height = 260,
  metric = 'revenue',
}: {
  points: TimePoint[];
  compare: boolean;
  height?: number;
  metric?: 'revenue' | 'orders';
}) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const data = useMemo(() => {
    const vals = points.map((p) => (metric === 'revenue' ? p.revenue : p.orders));
    const prevVals = points.map((p) => (metric === 'revenue' ? p.prevRevenue ?? 0 : p.prevOrders ?? 0));
    const max = Math.max(...vals, ...(compare ? prevVals : [0]), 1);
    const iw = W - PAD.left - PAD.right;
    const ih = H - PAD.top - PAD.bottom;
    const toXY = (i: number, v: number) => ({
      x: PAD.left + iw - (i / Math.max(1, points.length - 1)) * iw, // راست‌به‌چپ
      y: PAD.top + ih - (v / max) * ih,
    });
    const cur = vals.map((v, i) => toXY(i, v));
    const prev = prevVals.map((v, i) => toXY(i, v));
    return { vals, prevVals, max, cur, prev, iw, ih };
  }, [points, compare, metric]);

  if (points.length === 0) return <div className="empty-state">داده‌ای برای این بازه وجود ندارد</div>;

  const onMove = (e: React.MouseEvent) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const iw = W - PAD.left - PAD.right;
    const ratio = 1 - (relX - PAD.left) / iw; // ۰ = اولین نقطه (راست)
    const idx = Math.round(Math.max(0, Math.min(1, ratio)) * (points.length - 1));
    setHover(idx);
  };

  const gridLines = [0.25, 0.5, 0.75, 1];
  const hoverPt = hover !== null ? points[hover] : null;
  const hoverXY = hover !== null ? data.cur[hover] : null;
  const tipLeft = hoverXY ? `${(hoverXY.x / W) * 100}%` : 0;
  const tipTop = hoverXY ? `${(hoverXY.y / H) * 100}%` : 0;

  return (
    <div ref={ref} className="area-chart-wrap" style={{ position: 'relative' }} dir="ltr" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height, display: 'block' }} preserveAspectRatio="none">
        <defs>
          <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0071e3" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#0071e3" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {gridLines.map((g) => {
          const y = PAD.top + (H - PAD.top - PAD.bottom) * (1 - g);
          return (
            <g key={g}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y} y2={y} style={{ stroke: 'var(--border)' }} strokeWidth="1" />
              <text x={W - PAD.right - 2} y={y - 4} fontSize="10" style={{ fill: 'var(--ink-4)' }} textAnchor="end">
                {metric === 'revenue' ? compactToman(data.max * g) : toFa(Math.round(data.max * g))}
              </text>
            </g>
          );
        })}

        {compare && points.length > 1 && (
          <path d={smoothPath(data.prev)} fill="none" stroke="#93a5bb" strokeWidth="1.6" strokeDasharray="5 4" />
        )}

        {points.length > 1 && (
          <>
            <path
              d={`${smoothPath(data.cur)} L ${data.cur[data.cur.length - 1].x} ${H - PAD.bottom} L ${data.cur[0].x} ${H - PAD.bottom} Z`}
              fill="url(#areaFill)"
            />
            <path d={smoothPath(data.cur)} fill="none" stroke="#0071e3" strokeWidth="2.4" strokeLinecap="round" />
          </>
        )}

        {hoverXY && (
          <g>
            <line x1={hoverXY.x} x2={hoverXY.x} y1={PAD.top} y2={H - PAD.bottom} style={{ stroke: 'var(--ink)' }} strokeOpacity="0.3" strokeDasharray="3 3" />
            <circle cx={hoverXY.x} cy={hoverXY.y} r="4.5" fill="#0071e3" stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>

      {/* برچسب محور افقی — نمونه‌برداری برای جلوگیری از شلوغی */}
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 6px', fontSize: 11, color: '#8b9a8f', direction: 'rtl' }}>
        {points
          .map((p, i) => ({ p, i }))
          .filter(({ i }) => i === 0 || i === points.length - 1 || i % Math.ceil(points.length / 7) === 0)
          .slice(0, 8)
          .map(({ p, i }) => (
            <span key={i} style={{ fontWeight: hover === i ? 700 : 400, color: hover === i ? 'var(--ink)' : undefined }}>
              {p.label}
            </span>
          ))}
      </div>

      {hoverPt && hoverXY && (
        <div className="chart-tip" style={{ left: `clamp(80px, ${tipLeft}, calc(100% - 80px))`, top: tipTop }}>
          <div className="t-title">{hoverPt.label}</div>
          <div className="t-row">
            <span>فروش</span>
            <b>{`${compactToman(hoverPt.revenue)} تومان`}</b>
          </div>
          <div className="t-row">
            <span>سفارش</span>
            <b>{num(hoverPt.orders)}</b>
          </div>
          {compare && (
            <div className="t-row">
              <span>دوره قبل</span>
              <b>{`${compactToman(hoverPt.prevRevenue ?? 0)} تومان`}</b>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function Sparkline({ values, color = '#0071e3', height = 40 }: { values: number[]; color?: string; height?: number }) {
  const id = useMemo(() => `sg-${Math.random().toString(36).slice(2, 8)}`, []);
  const w = 220;
  const h = 48;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => ({
    x: (i / Math.max(1, values.length - 1)) * (w - 8) + 4,
    y: h - 4 - (v / max) * (h - 12),
  }));
  if (values.length < 2) return null;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width: '100%', height, display: 'block' }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.25" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${smoothPath(pts)} L ${pts[pts.length - 1].x} ${h} L ${pts[0].x} ${h} Z`} fill={`url(#${id})`} />
      <path d={smoothPath(pts)} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Donut({
  slices,
}: {
  slices: { name: string; share: number; value: number; color: string }[];
}) {
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const totalShare = slices.reduce((s, x) => s + x.share, 0) || 1;
  return (
    <div className="donut-wrap">
      <div style={{ position: 'relative', width: 150, height: 150, flexShrink: 0 }} dir="ltr">
        <svg viewBox="0 0 140 140" style={{ width: 150, height: 150, transform: 'rotate(-90deg)' }}>
          <circle cx="70" cy="70" r={r} fill="none" stroke="#f3ecd9" strokeWidth="17" />
          {slices.map((s) => {
            const len = (s.share / totalShare) * c;
            const el = (
              <circle
                key={s.name}
                cx="70" cy="70" r={r} fill="none"
                stroke={s.color} strokeWidth="17"
                strokeDasharray={`${Math.max(0, len - 2)} ${c}`}
                strokeDashoffset={-offset}
                style={{ transition: 'stroke-dasharray .5s, stroke-dashoffset .5s' }}
              />
            );
            offset += len;
            return el;
          })}
        </svg>
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
          <div>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{toFa(slices.length)} مورد</div>
            <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>گروه کالا</div>
          </div>
        </div>
      </div>
      <div className="donut-legend">
        {slices.map((s) => (
          <div className="row" key={s.name}>
            <i style={{ width: 10, height: 10, borderRadius: 3, background: s.color, display: 'inline-block' }} />
            <span style={{ color: '#4c5d54' }}>{s.name}</span>
            <span className="v">{num(s.value)} <span style={{ color: '#8b9a8f', fontWeight: 500, fontSize: 11.5 }}> ({s.share.toFixed(0)}٪)</span></span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** میله‌های افقی رتبه‌بندی (جایگزین سبک و خوانای چارت میله‌ای در RTL) */
export function RankBars({
  rows,
  color = '#0071e3',
  format,
}: {
  rows: { name: string; value: number; sub?: string }[];
  color?: string | ((i: number) => string);
  format: (v: number) => string;
}) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div>
      {rows.map((r, i) => (
        <div className="mini-bar-row" key={r.name}>
          <div className="lbl" title={r.name}>
            {r.name}
            {r.sub && <span style={{ color: '#8b9a8f', fontSize: 11 }}> — {r.sub}</span>}
          </div>
          <div className="progress">
            <i style={{ width: `${(r.value / max) * 100}%`, background: typeof color === 'function' ? color(i) : color }} />
          </div>
          <div className="val">{format(r.value)}</div>
        </div>
      ))}
      {rows.length === 0 && <div className="empty-state" style={{ padding: 20 }}>داده‌ای نیست</div>}
    </div>
  );
}

export const CHART_COLORS = ['#0071e3', '#12b5a5', '#f5a524', '#7a5af8', '#32b67a', '#ef5da8', '#f0643c', '#5b8def', '#8a97a8', '#b26a2a'];

/** طیف تک‌رنگ آبی — برای دسته‌بندی‌ها به جای رنگ‌های متفاوت */
export const BLUE_SCALE = ['#0071e3', '#4d8dff', '#84b3ff', '#b3d1ff', '#d6e6ff', '#e3eeff'];
