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
    parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d
  );
}

/** UTC epoch ms for a date key. Throws on invalid input — validate first. */
export function dateKeyToUtcMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/**
 * Server-local midnight (epoch ms) for a date key — the fast/log window
 * bounds, matching the naked-local timestamp convention (§6 craft notes).
 * Throws on invalid input — validate first.
 */
export function dateKeyToLocalMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).getTime();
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

const LOCAL_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/;

/**
 * Parse a LocalIsoSchema-shaped timestamp to epoch ms. Naked strings (no
 * zone) are server-local wall time — the app-wide convention (§6 craft
 * notes: only Z/offset is UTC); a trailing Z or ±HH:MM is honored as
 * UTC/offset. Throws on invalid input; validate with LocalIsoSchema first.
 */
export function localIsoToMs(iso: string): number {
  const match = LOCAL_ISO_RE.exec(iso);
  if (match === null) throw new Error(`unparseable timestamp "${iso}"`);
  const y = Number(match[1]);
  const mo = Number(match[2]);
  const d = Number(match[3]);
  const h = Number(match[4]);
  const mi = Number(match[5]);
  const s = match[6] !== undefined ? Number(match[6]) : 0;
  if (h > 23 || mi > 59 || s > 59) throw new Error(`out-of-range time in "${iso}"`);
  if (!isValidDateKey(`${match[1]}-${match[2]}-${match[3]}`)) {
    throw new Error(`unparseable timestamp "${iso}"`);
  }
  const zone = match[7];
  if (zone !== undefined) {
    const ms = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}${zone}`);
    if (Number.isNaN(ms)) throw new Error(`unparseable timestamp "${iso}"`);
    return ms;
  }
  return new Date(y, mo - 1, d, h, mi, s).getTime();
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
