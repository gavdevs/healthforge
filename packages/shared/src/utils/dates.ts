// Bare calendar-date keys ("YYYY-MM-DD", user-local, no time or zone) are the
// diary's and the weight log's canonical date format. Parsing is strict — a
// valid key must be a real calendar date, not just three number groups.

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateKey(key: string): boolean {
  if (!DATE_KEY_RE.test(key)) return false;
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const ms = Date.UTC(y, m - 1, d);
  const parsed = new Date(ms);
  return (
    parsed.getUTCFullYear() === y &&
    parsed.getUTCMonth() === m - 1 &&
    parsed.getUTCDate() === d
  );
}

/** UTC epoch ms for a date key. Throws on invalid input — validate first. */
export function dateKeyToUtcMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

export function utcMsToDateKey(ms: number): string {
  const d = new Date(ms);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** a − b, in whole days (positive when a is later). */
export function diffDays(a: string, b: string): number {
  return (dateKeyToUtcMs(a) - dateKeyToUtcMs(b)) / 86_400_000;
}

export function addDays(key: string, days: number): string {
  return utcMsToDateKey(dateKeyToUtcMs(key) + days * 86_400_000);
}

/** Today's key in the given IANA timezone (defaults to the system tz). */
export function todayKey(tz?: string): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  // en-CA yields "YYYY-MM-DD" directly
  return fmt.format(new Date());
}
