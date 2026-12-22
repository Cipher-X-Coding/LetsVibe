import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import {
  dayNumber, findMonth, isoDay, MONTHS, monthLength, monthStart, nextMonth, previousMonth, toJalali, weekday,
} from '../../api/src/reports/jalali';

const fa = (n: number) => n.toLocaleString('fa-IR', { useGrouping: false });
export const jalaliText = (iso: string) => {
  const d = toJalali(dayNumber(iso));
  return `${fa(d.day)} ${MONTHS[d.month - 1]} ${fa(d.year)}`;
};

export function DatePicker({ label, value, onChange, future }: {
  label: string; value: string; onChange: (iso: string) => void; future?: boolean;
}) {
  const today = dayNumber(new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10));
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [shown, setShown] = useState(() => monthStart(value ? dayNumber(value) : today));
  const root = useRef<HTMLSpanElement>(null);
  const month = toJalali(shown);
  // Reports look back; planning a campaign may look a year ahead.
  const last = future ? today + 366 : today;

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!root.current!.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return (
    <span className="date" ref={root} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}: {value ? jalaliText(value) : 'انتخاب'}
      </button>
      {open && (
        <div className="calendar" role="dialog" aria-label={label}>
          <div className="row">
            <button type="button" aria-label="ماه قبل" onClick={() => setShown(previousMonth(shown))}>‹</button>
            <button type="button" className="month-title" aria-expanded={picking} onClick={() => setPicking(!picking)}>
              {MONTHS[month.month - 1]} {fa(month.year)}<Icon name="chevron" size={14} />
            </button>
            <button type="button" aria-label="ماه بعد" disabled={nextMonth(shown) > last} onClick={() => setShown(nextMonth(shown))}>›</button>
          </div>
          {picking ? (
            <div className="months" key="months">
              <div className="row">
                <button type="button" aria-label="سال قبل" disabled={month.year <= 1390} onClick={() => setShown(findMonth(month.year - 1, month.month))}>‹</button>
                <b>{fa(month.year)}</b>
                <button type="button" aria-label="سال بعد" disabled={month.year >= toJalali(last).year} onClick={() => setShown(findMonth(month.year + 1, month.month))}>›</button>
              </div>
              {MONTHS.map((name, i) => (
                <button type="button" key={name} aria-pressed={i + 1 === month.month}
                  onClick={() => { setShown(findMonth(month.year, i + 1)); setPicking(false); }}>{name}</button>
              ))}
            </div>
          ) : (
          <div className="days" key={shown}>
            {['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'].map((d) => <span key={d} className="muted">{d}</span>)}
            {Array.from({ length: weekday(shown) }, (_, i) => <span key={`blank${i}`} />)}
            {Array.from({ length: monthLength(shown) }, (_, i) => shown + i).map((day) => (
              <button type="button" key={day} data-date={isoDay(day)} disabled={day > last} aria-pressed={isoDay(day) === value}
                onClick={() => { onChange(isoDay(day)); setOpen(false); }}>{fa(day - shown + 1)}</button>
            ))}
          </div>
          )}
        </div>
      )}
    </span>
  );
}
