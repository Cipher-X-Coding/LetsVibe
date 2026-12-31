import { useId } from 'react';
import type { DisplayOrder } from './api';

const POINTS = [
  [50, 25], [68, 32], [78, 48], [70, 67], [53, 78], [34, 70],
  [23, 53], [29, 34], [43, 43], [59, 53], [82, 62], [18, 43],
] as const;

function markerPoint(key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const point = POINTS[hash % POINTS.length]!;
  return { left: point[0], top: point[1], delay: hash % 7 * 90 };
}

/** A decorative, location-independent globe for the live store display. */
export function StoreGlobe({ orders, freshKeys }: { orders: DisplayOrder[]; freshKeys: readonly string[] }) {
  const uid = useId().replace(/:/g, '');
  const ocean = `ocean-${uid}`;
  const land = `land-${uid}`;
  const shade = `shade-${uid}`;
  const clip = `clip-${uid}`;
  const markers = orders.slice(0, 8).map((order) => ({
    order,
    fresh: freshKeys.includes(order.key),
    ...markerPoint(order.key),
  }));

  return (
    <div className="tv-globe-visual">
      <svg className="tv-globe-svg" viewBox="0 0 400 400" role="img"
        aria-label="کرهٔ زمین؛ نقاط و برچسب‌ها نماد سفارش‌های زنده‌اند و موقعیت مکانی نیستند">
        <title>کرهٔ زمین؛ نمایش نمادین سفارش‌های زنده</title>
        <defs>
          <radialGradient id={ocean} cx="34%" cy="26%" r="82%">
            <stop offset="0%" stopColor="#1d4ed8" />
            <stop offset="44%" stopColor="#0b3b82" />
            <stop offset="100%" stopColor="#020617" />
          </radialGradient>
          <linearGradient id={land} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#e0f2fe" />
            <stop offset="48%" stopColor="#67e8f9" />
            <stop offset="100%" stopColor="#1d4ed8" />
          </linearGradient>
          <radialGradient id={shade} cx="35%" cy="28%" r="75%">
            <stop offset="42%" stopColor="#020617" stopOpacity="0" />
            <stop offset="100%" stopColor="#020617" stopOpacity=".82" />
          </radialGradient>
          <clipPath id={clip}><circle cx="200" cy="200" r="150" /></clipPath>
        </defs>

        <ellipse className="tv-globe-orbit" cx="200" cy="200" rx="184" ry="70" transform="rotate(-18 200 200)" />
        <circle className="tv-globe-halo" cx="200" cy="200" r="164" />
        <circle className="tv-globe-atmosphere" cx="200" cy="200" r="154" />
        <g clipPath={`url(#${clip})`}>
          <circle cx="200" cy="200" r="150" fill={`url(#${ocean})`} />
          <g className="tv-globe-grid" fill="none" stroke="#93c5fd" strokeOpacity=".16" strokeWidth="1">
            <ellipse cx="200" cy="200" rx="48" ry="150" />
            <ellipse cx="200" cy="200" rx="102" ry="150" />
            <ellipse cx="200" cy="200" rx="145" ry="150" />
            <path d="M50 200H350M62 151H338M62 249H338M91 108H309M91 292H309" />
          </g>
          <g className="tv-globe-map" fill={`url(#${land})`} opacity=".82">
            {/* Simplified continents; decorative rather than a geographical data source. */}
            <path d="M70 105 103 82 139 88 157 108 145 127 133 153 108 151 94 132 72 128Z" />
            <path d="M143 174 169 181 181 207 169 239 153 275 141 251 134 217 119 195Z" />
            <path d="M198 105 221 91 244 99 253 119 235 135 213 128 202 119Z" />
            <path d="M202 153 239 146 264 171 257 207 235 254 214 267 199 231 187 190Z" />
            <path d="M244 94 294 86 335 113 327 145 296 163 265 148 250 124Z" />
            <path d="M291 239 323 230 350 249 342 274 307 281 284 261Z" />
            <path d="M151 60 166 60 174 70 158 70Z" opacity=".7" />
          </g>
          <g className="tv-globe-clouds" fill="none" stroke="#bfdbfe" strokeOpacity=".2" strokeWidth="3" strokeLinecap="round">
            <path d="M79 177c27-18 54-14 76 3" />
            <path d="M211 90c28-12 55-7 75 9" />
            <path d="M116 279c25 13 49 15 72 5" />
          </g>
          <circle cx="200" cy="200" r="150" fill={`url(#${shade})`} />
          <ellipse className="tv-globe-shine" cx="139" cy="117" rx="105" ry="60" fill="#fff" opacity=".09" />
        </g>
        <circle className="tv-globe-rim" cx="200" cy="200" r="150" />
        <path className="tv-globe-arc" d="M70 111A150 150 0 0 1 292 70" />
      </svg>
      <div className="tv-globe-markers" aria-hidden="true">
        {markers.map(({ order, fresh, left, top, delay }, index) => (
          <span key={order.key} className={`tv-globe-marker ${fresh ? 'is-fresh' : ''} ${left > 50 ? 'label-left' : ''}`}
            style={{ left: `${left}%`, top: `${top}%`, animationDelay: `${delay}ms` }}>
            {index < 4 && <span className="tv-globe-marker-label">#{order.number}</span>}
          </span>
        ))}
      </div>
    </div>
  );
}
