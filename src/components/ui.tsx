import { TrendingDown, TrendingUp, Minus } from 'lucide-react';
import { pct, deltaTone } from '../lib/format';
import type { OrderStatus } from '../lib/types';
import { STATUS_LABELS } from '../lib/types';

export function Delta({ value, invert = false, suffix = 'نسبت به دوره قبل' }: { value: number; invert?: boolean; suffix?: string }) {
  const tone = deltaTone(value, invert);
  const Icon = tone === 'up' ? TrendingUp : tone === 'down' ? TrendingDown : Minus;
  return (
    <span className="kpi-foot">
      <span className={`delta ${tone}`}>
        <Icon size={13} strokeWidth={2.5} />
        {pct(value)}
      </span>
      <span>{suffix}</span>
    </span>
  );
}

export function StatusPill({ status }: { status: OrderStatus }) {
  return <span className={`status-pill st-${status}`}>{STATUS_LABELS[status]}</span>;
}

export function CardHeader({ title, sub, right }: { title: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="card-hd">
      <div>
        <h3>{title}</h3>
        {sub && <div className="sub">{sub}</div>}
      </div>
      <div className="spacer" />
      {right}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="chart-legend">
      {items.map((it) => (
        <span key={it.label}>
          <i style={{ background: it.dashed ? 'transparent' : it.color, borderTop: it.dashed ? `2.5px dashed ${it.color}` : undefined, height: it.dashed ? 0 : undefined, borderRadius: 3, width: 14 }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '');
}

const AVATAR_COLORS = ['#2b7fff', '#12b5a5', '#f5a524', '#7a5af8', '#32b67a', '#ef5da8'];
export function avatarColor(seed: number) {
  return AVATAR_COLORS[Math.abs(seed) % AVATAR_COLORS.length];
}
