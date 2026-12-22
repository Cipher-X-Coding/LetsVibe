import { toJalali, findMonth, monthLength, dayNumber, isoDay } from './jalali.js';

const DAY = 86_400_000;
const hijri = new Intl.DateTimeFormat('en-US-u-ca-islamic-umalqura', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });

/** Computed lunar date; Iran's official calendar can differ by a day. */
export function toHijri(day: number) {
  const parts = Object.fromEntries(hijri.formatToParts(day * DAY + DAY / 2).map((p) => [p.type, Number.parseInt(p.value, 10)]));
  return { year: parts.year!, month: parts.month!, day: parts.day! };
}

export interface Occurrence { year: number; from: number; to: number }
interface Occasion {
  key: string;
  name: string;
  lunar?: boolean;
  /** The occurrence starting on this day, if one does. `to` is the last day included. */
  startingOn(day: number): Occurrence | undefined;
}

function jalali(key: string, name: string, month: number, day: number, last: (year: number) => number): Occasion {
  return {
    key, name,
    startingOn: (start) => {
      const d = toJalali(start);
      return d.month === month && d.day === day ? { year: d.year, from: start, to: last(d.year) } : undefined;
    },
  };
}
const jalaliDay = (year: number, month: number, day: number) => findMonth(year, month) + day - 1;

function gregorian(key: string, name: string, month: number, day: number): Occasion {
  return {
    key, name,
    startingOn: (start) => {
      const d = new Date(start * DAY);
      return d.getUTCMonth() + 1 === month && d.getUTCDate() === day
        ? { year: d.getUTCFullYear(), from: start, to: start } : undefined;
    },
  };
}

function lunar(key: string, name: string, month: number, day: number, lead: number, last: (from: number) => number): Occasion {
  return {
    key, name, lunar: true,
    startingOn: (start) => {
      const d = toHijri(start + lead);
      return d.month === month && d.day === day ? { year: d.year, from: start, to: last(start) } : undefined;
    },
  };
}

export const OCCASIONS: Occasion[] = [
  jalali('nowruz', 'نوروز', 1, 1, (y) => jalaliDay(y, 1, 13)),
  jalali('school', 'بازگشایی مدارس', 6, 15, (y) => jalaliDay(y, 7, 7)),
  jalali('yalda', 'یلدا', 9, 23, (y) => jalaliDay(y, 9, 30)),
  jalali('eid-night', 'شب عید', 12, 15, (y) => findMonth(y, 12) + monthLength(findMonth(y, 12)) - 1),
  gregorian('valentine', 'ولنتاین', 2, 14),
  gregorian('singles', '۱۱.۱۱', 11, 11),
  {
    key: 'black-friday', name: 'بلک‌فرایدی',
    // The Friday after the fourth Thursday of November, through Monday.
    startingOn: (start) => {
      const d = new Date(start * DAY);
      return d.getUTCMonth() === 10 && d.getUTCDay() === 5 && d.getUTCDate() >= 23 && d.getUTCDate() <= 29
        ? { year: d.getUTCFullYear(), from: start, to: start + 3 } : undefined;
    },
  },
  lunar('ramadan', 'رمضان', 9, 1, 0, (from) => {
    let day = from + 28;
    while (toHijri(day + 1).month === 9) day++;
    return day;
  }),
  lunar('muharram', 'محرم (دههٔ اول)', 1, 1, 0, (from) => from + 9),
  lunar('mother', 'روز مادر', 6, 20, 7, (from) => from + 7),
  lunar('father', 'روز پدر', 7, 13, 7, (from) => from + 7),
];

/** Occurrences that start no later than `until`, newest first, looking a few years back. */
export function occurrences(occasion: Occasion, until: number): Occurrence[] {
  const found: Occurrence[] = [];
  for (let day = until; day > until - 1150 && found.length < 3; day--) {
    const occurrence = occasion.startingOn(day);
    if (occurrence) found.push(occurrence);
  }
  return found;
}

export { dayNumber, isoDay };
