// تبدیل میلادی <-> شمسی (تقویم جلالی، چرخه ۳۳ ساله) + قالب‌بندی فارسی تاریخ

export const J_MONTHS = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
];

const WEEKDAYS = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'شنبه'];

function isLeapJalali(y: number) {
  return [1, 5, 9, 13, 17, 22, 26, 30].includes(((y % 33) + 33) % 33);
}

/** مبدا: ۲۱ مارس ۱۹۶۲ = ۱ فروردین ۱۳۴۱ */
const EPOCH = Date.UTC(1962, 2, 21);

export function toJalali(ts: number) {
  const d = new Date(ts);
  const dayTs = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  let remaining = Math.floor((dayTs - EPOCH) / 86400000);
  let y = 1341;
  for (;;) {
    const yearDays = isLeapJalali(y) ? 366 : 365;
    if (remaining < yearDays) break;
    remaining -= yearDays;
    y++;
  }
  const monthDays = [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, 30, isLeapJalali(y) ? 30 : 29];
  let m = 1;
  for (let i = 0; i < 12; i++) {
    if (remaining < monthDays[i]) { m = i + 1; break; }
    remaining -= monthDays[i];
  }
  return { jy: y, jm: m, jd: remaining + 1 };
}

export function faDate(ts: number, opts?: { weekday?: boolean; short?: boolean }) {
  const { jy, jm, jd } = toJalali(ts);
  const base = opts?.short ? `${jd} ${J_MONTHS[jm - 1]}` : `${jd} ${J_MONTHS[jm - 1]} ${jy}`;
  return opts?.weekday ? `${WEEKDAYS[new Date(ts).getDay()]}، ${base}` : base;
}

export function faShortDate(ts: number) {
  const { jm, jd } = toJalali(ts);
  return `${jd} ${J_MONTHS[jm - 1]}`;
}

export function faMonthLabel(ts: number) {
  const { jy, jm } = toJalali(ts);
  return `${J_MONTHS[jm - 1]} ${jy}`;
}

export function weekdayName(ts: number) {
  return WEEKDAYS[new Date(ts).getDay()];
}

/** تبدیل تاریخ شمسی به timestamp میلادی (برای ورودی CSV) */
export function jalaliToTs(jy: number, jm: number, jd: number): number {
  let days = 0;
  for (let y = 1341; y < jy; y++) days += isLeapJalali(y) ? 366 : 365;
  const monthDays = [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, 30, isLeapJalali(jy) ? 30 : 29];
  for (let m = 1; m < jm; m++) days += monthDays[m - 1];
  days += jd - 1;
  return EPOCH + days * 86400000;
}
