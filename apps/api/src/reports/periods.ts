import { findMonth, monthLength, monthStart, previousMonth, toJalali, weekday, yearBefore, yearStart } from './jalali.js';

export const PRESETS = ['today', 'yesterday', '7d', '30d', 'month', 'lastMonth', 'year', 'custom'] as const;
export type Preset = (typeof PRESETS)[number];
export type Compare = 'previous' | 'year';
export const UNITS = ['hour', 'day', 'week', 'month', 'year'] as const;
export type Unit = (typeof UNITS)[number];

/** Wall-clock time of the store: a day number and seconds since its midnight. */
export interface Moment { day: number; second: number }
/** `from` is included, `to` is not. */
export interface Range { from: Moment; to: Moment }

const at = (day: number, second = 0): Moment => ({ day, second });

export function currentRange(preset: Preset, now: Moment, custom?: { from: number; to: number }): Range {
  const today = now.day;
  const days = (from: number, to: number) => ({ from: at(from), to: at(to) });
  switch (preset) {
    case 'today': return days(today, today + 1);
    case 'yesterday': return days(today - 1, today);
    case '7d': return days(today - 6, today + 1);
    case '30d': return days(today - 29, today + 1);
    case 'month': return days(monthStart(today), today + 1);
    case 'lastMonth': return days(previousMonth(monthStart(today)), monthStart(today));
    case 'year': return days(yearStart(today), today + 1);
    case 'custom': return days(custom!.from, custom!.to + 1);
  }
}

/**
 * The range to compare with. While the current range is still running, the comparison
 * stops at the same point: same number of days, and the same time on the last one.
 */
export function compareRange(preset: Preset, compare: Compare, range: Range, now: Moment): Range {
  const start = range.from.day;
  const days = range.to.day - start;
  const running = start <= now.day && range.to.day === now.day + 1;
  const cut = (from: number, lastDay: number, limit: number): Range => {
    if (!running) return { from: at(from), to: at(Math.min(lastDay + 1, limit)) };
    // The period before is shorter: take all of it.
    return { from: at(from), to: lastDay >= limit ? at(limit) : at(lastDay, now.second) };
  };

  if (compare === 'year') {
    const from = yearBefore(start);
    if (preset === 'lastMonth') return { from: at(from), to: at(from + monthLength(from)) };
    return cut(from, yearBefore(range.to.day - 1), Infinity);
  }
  if (preset === 'month' || preset === 'lastMonth') {
    const from = previousMonth(start);
    return preset === 'lastMonth' ? { from: at(from), to: at(start) } : cut(from, from + days - 1, start);
  }
  if (preset === 'year') {
    const year = toJalali(start).year - 1;
    const from = findMonth(year, 1);
    return cut(from, from + days - 1, start);
  }
  return cut(start - days, start - 1, start);
}

export function autoUnit(range: Range): Unit {
  const days = range.to.day - range.from.day;
  if (days <= 1) return 'hour';
  if (days <= 62) return 'day';
  if (days <= 186) return 'week';
  return 'month';
}

/** Identifies the chart point a moment belongs to: the first day of its unit (and hour). */
export function bucketOf(unit: Unit, day: number, hour: number): string {
  switch (unit) {
    case 'hour': return `${day}:${hour}`;
    case 'day': return `${day}`;
    case 'week': return `${day - weekday(day)}`;
    case 'month': return `${monthStart(day)}`;
    case 'year': return `${yearStart(day)}`;
  }
}

/** All chart points of a range in order, including empty ones. */
export function buckets(unit: Unit, range: Range): { key: string; day: number; hour: number }[] {
  const result = new Map<string, { key: string; day: number; hour: number }>();
  const last = range.to.second > 0 ? range.to.day : range.to.day - 1;
  for (let day = range.from.day; day <= last; day++) {
    const hours = unit !== 'hour' ? 1 : day === range.to.day && range.to.second > 0 ? Math.ceil(range.to.second / 3600) : 24;
    for (let hour = 0; hour < hours; hour++) {
      const key = bucketOf(unit, day, hour);
      // A week, month or year cut by the range is labelled with the first day inside it.
      if (!result.has(key)) result.set(key, { key, day, hour });
    }
  }
  return [...result.values()];
}
