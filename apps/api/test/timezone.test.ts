import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { localDate, localHour, zoneName } from '../src/reports/timezone.js';
import { storeInfo } from '../src/sync/payload.js';

const clock = new Date('2026-12-30T20:45:00Z');

describe('store timezones', () => {
  it('accepts named zones and fixed offsets, and falls back to UTC', () => {
    for (const timezone of ['UTC', 'Asia/Tehran', 'America/New_York', '+03:30', '-05:00']) {
      assert.equal(zoneName(timezone), timezone);
    }
    for (const [timezone, expected] of [
      ['+03', '+03:00'], ['+0330', '+03:30'], ['-05', '-05:00'], ['-0500', '-05:00'],
      ['asia/tehran', 'Asia/Tehran'], ['utc', 'UTC'],
    ] as const) {
      assert.equal(zoneName(timezone), expected, timezone);
    }
    for (const timezone of ['bad', '+99:99', '+24:00', '+03:60', '+3:30', 'Z', 'UTC+3']) {
      assert.equal(zoneName(timezone), 'UTC', timezone);
    }
  });

  it('uses the same local day and waking hour as the reports', () => {
    const actual = ['UTC', 'Asia/Tehran', 'America/New_York', '+03:30', '-05:00', 'bad'].map((timezone) => [
      timezone, localDate(timezone, clock), localHour(timezone, clock),
    ]);
    assert.deepEqual(actual, [
      ['UTC', '2026-12-30', 20],
      ['Asia/Tehran', '2026-12-31', 0],
      ['America/New_York', '2026-12-30', 15],
      ['+03:30', '2026-12-31', 0],
      ['-05:00', '2026-12-30', 15],
      ['bad', '2026-12-30', 20],
    ]);
  });

  it('normalizes the timezone sent by the plugin before it is stored', () => {
    const info = { name: 'فروشگاه', currency: 'IRT', piiEnabled: false };
    for (const [timezone, expected] of [
      ['UTC', 'UTC'], ['Asia/Tehran', 'Asia/Tehran'], ['+03:30', '+03:30'], ['-05:00', '-05:00'],
      ['+0330', '+03:30'], ['-05', '-05:00'], ['asia/tehran', 'Asia/Tehran'], ['bad', 'UTC'],
    ] as const) {
      assert.equal(storeInfo.parse({ ...info, timezone }).timezone, expected);
    }
  });
});
