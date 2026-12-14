// Sets the browser is holding because the server has not confirmed them (§5.2,
// §8.4: `kept here` / `unsent`, never `saved` before the server says so).
//
// The rebuild's acceptance line is that a session survives a reload mid-way. A
// *written* set survives because it is on the server and the session route reads
// it back by `ref`; a set whose write failed survives here, in the browser, keyed
// by the same `ref`, so reloading the session shows the same row with the same
// `kept here` on it and the retry can still go out.
//
// The payload is kept whole (the exact body the PUT would have carried) rather
// than a summary: a draft that has to be reconstructed from the form is how a
// retry silently changes what the owner recorded. Nothing here marks a row saved;
// only a server response does that, and the caller drops the draft at that point.

import type { SetUpsertInput } from '@healthforge/shared/schemas';

/** One unconfirmed set write. */
export interface KeptSet {
  /** the flat address in the session (§5.2's one-number address) */
  flat: number;
  /** the exact body the failed write carried, minus the session ref */
  payload: Omit<SetUpsertInput, 'ref'>;
  /** epoch ms of the attempt, so the retries keep their order */
  at: number;
}

/** One storage key per session: a kept set belongs to the session it was written in. */
export function keptKey(ref: string): string {
  return `healthforge:session:${ref}:kept`;
}

/** The unconfirmed writes for a session, oldest first. Never throws, never invents. */
export function readKept(ref: string): KeptSet[] {
  try {
    const raw = localStorage.getItem(keptKey(ref));
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const kept: KeptSet[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) continue;
      const { flat, payload, at } = entry as Record<string, unknown>;
      if (typeof flat !== 'number' || typeof at !== 'number') continue;
      if (typeof payload !== 'object' || payload === null) continue;
      kept.push({ flat, payload: payload as KeptSet['payload'], at });
    }
    return kept.sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
}

/**
 * Hold a set. Re-keeping the same address replaces the earlier attempt rather
 * than queueing a second one — a set is one row, and its last edit is the truth.
 */
export function keepSet(ref: string, kept: KeptSet): KeptSet[] {
  const next = [...readKept(ref).filter((entry) => entry.flat !== kept.flat), kept].sort(
    (a, b) => a.at - b.at,
  );
  writeKept(ref, next);
  return next;
}

/** Forget a set — only after the server confirmed it, or after an explicit discard. */
export function dropKept(ref: string, flat: number): KeptSet[] {
  const next = readKept(ref).filter((entry) => entry.flat !== flat);
  writeKept(ref, next);
  return next;
}

function writeKept(ref: string, kept: ReadonlyArray<KeptSet>): void {
  try {
    if (kept.length === 0) localStorage.removeItem(keptKey(ref));
    else localStorage.setItem(keptKey(ref), JSON.stringify(kept));
  } catch {
    // storage disabled or full: the row still reads `kept here` for this page
  }
}
