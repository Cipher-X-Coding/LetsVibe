import test from 'node:test';
import assert from 'node:assert/strict';

await import('../ravand/assets/jalali-picker.js');
const J = globalThis.RavandJalali;
const day = (iso) => Date.parse(`${iso}T12:00:00Z`);
const jalali = (iso) => Object.values(J.parts(day(iso)));

test('Nowruz and leap years', () => {
  assert.deepEqual(J.parts(day('2025-03-20')), { month: 12, day: 30, year: 1403 });
  assert.deepEqual(J.parts(day('2025-03-21')), { month: 1, day: 1, year: 1404 });
  assert.deepEqual(J.parts(day('2026-03-20')), { month: 12, day: 29, year: 1404 });
  assert.deepEqual(J.parts(day('2026-03-21')), { month: 1, day: 1, year: 1405 });
  assert.equal(jalali('2026-12-22').length, 3);
  assert.equal(J.label(day('2026-12-22')), '۱ دی ۱۴۰۵');
});

test('month navigation and lengths', () => {
  let month = J.findMonth(1403, 1, day('2026-12-22'));
  assert.equal(J.iso(month), '2024-03-20');
  const lengths = [];
  for (let i = 0; i < 12; i++, month = J.nextMonth(month)) lengths.push(J.monthLength(month));
  assert.deepEqual(lengths, [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, 30, 30]);
  assert.equal(J.monthLength(J.previousMonth(J.findMonth(1405, 1, month))), 29);
});
