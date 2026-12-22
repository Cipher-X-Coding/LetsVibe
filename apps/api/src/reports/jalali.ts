// Jalali calendar on "day numbers" (days since 1970-01-01). Shared with the web app, so no imports.

export interface JalaliDate { year: number; month: number; day: number }

const DAY = 86_400_000;
export const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const format = new Intl.DateTimeFormat('en-US-u-ca-persian', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
const cache = new Map<number, JalaliDate>();

export function toJalali(day: number): JalaliDate {
  let result = cache.get(day);
  if (!result) {
    const parts = Object.fromEntries(format.formatToParts(day * DAY + DAY / 2).map((p) => [p.type, Number.parseInt(p.value, 10)]));
    result = { year: parts.year!, month: parts.month!, day: parts.day! };
    cache.set(day, result);
  }
  return result;
}

export const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
export const isoDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
/** 0 is Saturday, the first day of the week. */
export const weekday = (day: number) => (((day + 5) % 7) + 7) % 7;

export const monthStart = (day: number) => day - toJalali(day).day + 1;
export const nextMonth = (start: number) => monthStart(start + 31);
export const previousMonth = (start: number) => monthStart(start - 1);
export const monthLength = (start: number) => nextMonth(start) - start;

/** First day of the given month; month may fall outside 1..12 to move across years. */
export function findMonth(year: number, month: number): number {
  const wanted = year * 12 + month - 1;
  // A mean-length estimate lands within a month or two; step the rest of the way.
  let start = monthStart(Math.round((wanted - 1348 * 12 - 9) * 30.4369));
  const index = () => toJalali(start).year * 12 + toJalali(start).month - 1;
  while (index() < wanted) start = nextMonth(start);
  while (index() > wanted) start = previousMonth(start);
  return start;
}

export const yearStart = (day: number) => findMonth(toJalali(day).year, 1);

/** The same date a year earlier; 30 Esfand of a leap year becomes 29 Esfand. */
export function yearBefore(day: number): number {
  const date = toJalali(day);
  const start = findMonth(date.year - 1, date.month);
  return start + Math.min(date.day, monthLength(start)) - 1;
}
