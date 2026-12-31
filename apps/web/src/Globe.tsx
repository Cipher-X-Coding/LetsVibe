import { useId } from 'react';
import type { DisplayOrder } from './api';
import { EARTH_LIGHTS, LAND_PATH } from './globe-map';

// Marker positions are deliberately arbitrary. They visualize recent order keys;
// they are not coordinates and must never be presented as order geolocation.
const POINTS = [
  [50, 25], [64, 29], [75, 40], [78, 54], [69, 68], [56, 77],
  [40, 76], [27, 65], [21, 51], [27, 37], [39, 29], [48, 43],
  [59, 49], [35, 55],
] as const;

function markerPoint(key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const point = POINTS[hash % POINTS.length]!;
  // The SVG viewBox is cropped to the globe (50 50 300 300).
  return { left: (point[0] * 4 - 50) / 3, top: (point[1] * 4 - 50) / 3, delay: hash % 7 * 90 };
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
      <svg className="tv-globe-svg" viewBox="50 50 300 300" role="img"
        aria-label="Decorative globe. Order markers are symbolic and do not show real order locations">
        <title>Decorative globe with symbolic live-order markers</title>
        <defs>
          <radialGradient id={ocean} cx="36%" cy="27%" r="82%">
            <stop offset="0%" stopColor="#102c7d" />
            <stop offset="42%" stopColor="#071b5c" />
            <stop offset="76%" stopColor="#06134b" />
            <stop offset="100%" stopColor="#020719" />
          </radialGradient>
          <linearGradient id={land} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#315da7" />
            <stop offset="48%" stopColor="#173b7d" />
            <stop offset="100%" stopColor="#081a46" />
          </linearGradient>
          <radialGradient id={shade} cx="35%" cy="28%" r="76%">
            <stop offset="35%" stopColor="#020617" stopOpacity="0" />
            <stop offset="78%" stopColor="#020617" stopOpacity=".22" />
            <stop offset="100%" stopColor="#020617" stopOpacity=".72" />
          </radialGradient>
          <clipPath id={clip}><circle cx="200" cy="200" r="150" /></clipPath>
        </defs>

        <circle className="tv-globe-atmosphere" cx="200" cy="200" r="154" />
        <g clipPath={`url(#${clip})`}>
          <circle cx="200" cy="200" r="150" fill={`url(#${ocean})`} />
          <path className="tv-globe-map" d={LAND_PATH} fill={`url(#${land})`}
            stroke="#3865a8" strokeOpacity=".32" strokeWidth=".65" />
          <circle cx="200" cy="200" r="150" fill={`url(#${shade})`} />
          <g className="tv-globe-lights" fill="#fff2b8">
            {EARTH_LIGHTS.map((light, index) => (
              <g key={light.name}>
                <circle cx={light.x} cy={light.y} r={index % 4 === 0 ? 2.8 : 1.8} opacity={index % 3 === 0 ? '.95' : '.7'} />
                <circle cx={light.x + (index % 2 ? 3.2 : -2.8)} cy={light.y + (index % 3 ? 2.1 : -2.4)} r="1" opacity=".65" />
                <circle cx={light.x + (index % 2 ? -2.1 : 3.8)} cy={light.y + (index % 2 ? -2.8 : 2.7)} r=".75" opacity=".5" />
              </g>
            ))}
          </g>
          <ellipse className="tv-globe-shine" cx="139" cy="117" rx="105" ry="60" fill="#fff" opacity=".045" />
        </g>
        <circle className="tv-globe-rim" cx="200" cy="200" r="150" />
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
