import { MONTHS, dayNumber, toJalali } from '../../api/src/reports/jalali';
import type { Report } from './api';
import { number } from './Filters';

/** Persian labels shared by the dashboard and the full-screen display. */
export function chartLabel(point: { day: string; hour?: number }, unit: Report['unit']) {
  if (unit === 'hour') return `ساعت ${number(point.hour!)}`;
  const d = toJalali(dayNumber(point.day));
  const month = `${MONTHS[d.month - 1]}`;
  if (unit === 'month') return `${month} ${d.year.toLocaleString('fa-IR', { useGrouping: false })}`;
  if (unit === 'year') return d.year.toLocaleString('fa-IR', { useGrouping: false });
  const day = `${number(d.day)} ${month}`;
  return unit === 'week' ? `هفتهٔ ${day}` : day;
}

/** The short label under a chart column. */
export function chartShort(point: { day: string; hour?: number }, unit: Report['unit']) {
  if (unit === 'hour') return number(point.hour!);
  const d = toJalali(dayNumber(point.day));
  if (unit === 'year') return d.year.toLocaleString('fa-IR', { useGrouping: false });
  return unit === 'month' || d.day === 1 ? MONTHS[d.month - 1]! : number(d.day);
}
