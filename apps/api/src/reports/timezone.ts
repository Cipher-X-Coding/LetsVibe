import { sql, type SQL } from 'drizzle-orm';

const FIXED_OFFSET = /^[+-]\d{2}:\d{2}$/;

/**
 * WordPress sends an IANA name or a fixed offset. Keep the value only when
 * JavaScript can use it; the same UTC fallback is used by every report path.
 */
export function zoneName(timezone: string): string {
  try {
    // Intl also accepts compact offsets and case-insensitive IANA names. Use
    // its canonical value so PostgreSQL gets the same timezone we validate.
    return new Intl.DateTimeFormat('en', { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

/**
 * PostgreSQL reads offset strings with the opposite sign, so fixed offsets
 * are passed as intervals. Named zones are passed as timezone names.
 */
export function zone(timezone: string): { sql: SQL; name: string } {
  const name = zoneName(timezone);
  return { sql: FIXED_OFFSET.test(name) ? sql`${name}::interval` : sql`${name}::text`, name };
}

/** The calendar day at an instant in the store's timezone. */
export function localDate(timezone: string, clock: Date): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: zoneName(timezone), year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(clock);
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The hour at an instant in the store's timezone, from 0 through 23. */
export function localHour(timezone: string, clock: Date): number {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: zoneName(timezone), hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(clock);
  return Number(parts.find((item) => item.type === 'hour')!.value);
}
