// Pure display helpers for the P6 tracker cards — the live fast timer, the
// history list's clock ranges, and the water card's numbers. Client-clock
// display only: the DB stores server timestamps; these never touch state.

import type { UnitsDisplay } from '@healthforge/shared/schemas';
import { formatWaterMl } from '@healthforge/shared/utils';

/** "16:04:32" — the live timer's ticking readout (hours may exceed 24). */
export function formatElapsedClock(startedAtMs: number, nowMs: number): string {
  const totalSec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}`;
}

/** "16h 24m" / "1d 12h" — a history row's whole-minute duration. */
export function formatDurationMin(min: number): string {
  const total = Math.max(0, Math.round(min));
  if (total < 60) return `${total}m`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h < 24) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return hh > 0 ? `${d}d ${hh}h` : `${d}d`;
}

/** "20:00" — a wall-clock readout of an epoch-ms timestamp, user-local. */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The datetime-local input value for an epoch-ms timestamp (naked local ISO). */
export function toLocalInputValue(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2): string => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "1,250 ml" / "42.3 fl oz (1,250 ml)" — the water card's running total. */
export function formatMl(ml: number, display: UnitsDisplay = 'metric'): string {
  return formatWaterMl(ml, display);
}
