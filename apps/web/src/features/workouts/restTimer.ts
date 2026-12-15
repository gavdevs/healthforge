// The rest block (§5.2): a countdown that exists only while resting, names the
// next set instead of counting abstractly, and survives a reload.
//
// The state is deliberately tiny and time-based rather than interval-based: a
// start epoch, a length, and the set it is before. A reload (or a second tab)
// recomputes the remaining seconds from the clock, so nothing has to be kept
// ticking in the background for the row to be right when the screen comes back —
// which is the same reason a *set* survives a reload: the truth is on the server
// or in the storage, never in a component's memory.
//
// The rest length is a plain default for now. Nothing in the model stores a
// per-exercise rest target yet, and inventing one per set would be a number with
// no basis; the owner can move it by 15 s, which is the one correction the block
// offers in the plan's own drawing.

/** 90 s — the block's starting length until a rest target is a real stored fact. */
export const DEFAULT_REST_S = 90;

/** The smallest step the block offers, and the bounds it clamps to. */
export const REST_STEP_S = 15;
const MIN_REST_S = 0;
const MAX_REST_S = 15 * 60;

export interface RestState {
  /** epoch ms when this rest began */
  startedAt: number;
  /** the rest's length in seconds */
  seconds: number;
  /**
   * the flat address of the set this rest is before (§5.2: "next: set 3, 8 reps").
   * The block reads that set's own ordinal and reps off the session read when it
   * renders, so the countdown never carries a second copy of what the log says.
   */
  next: number;
}

/** A rest beginning now, before `next`. */
export function startRest(
  next: number,
  now: number = Date.now(),
  seconds: number = DEFAULT_REST_S,
): RestState {
  return { startedAt: now, seconds, next };
}

/** Seconds left, floored at zero — a finished rest is zero, not a negative. */
export function restRemaining(state: RestState, now: number = Date.now()): number {
  const elapsed = Math.max(0, (now - state.startedAt) / 1000);
  return Math.max(0, Math.round(state.seconds - elapsed));
}

/** Whether the block is on screen at all. */
export function isResting(state: RestState, now: number = Date.now()): boolean {
  return restRemaining(state, now) > 0;
}

/**
 * ±15 s. Extending a finished rest restarts it from now rather than re-adding
 * time to a clock that already ran out; shrinking clamps at zero.
 */
export function adjustRest(
  state: RestState,
  deltaSeconds: number,
  now: number = Date.now(),
): RestState {
  const remaining = restRemaining(state, now);
  const next = Math.min(MAX_REST_S, Math.max(MIN_REST_S, remaining + deltaSeconds));
  return { ...state, startedAt: now, seconds: next };
}

/** The storage key: one rest per session, so two sessions cannot share a countdown. */
export function restKey(ref: string): string {
  return `healthforge:rest:${ref}`;
}

/** The stored rest for a session, or null when none is running or the row is unreadable. */
export function readRest(ref: string): RestState | null {
  try {
    const raw = localStorage.getItem(restKey(ref));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { startedAt, seconds, next } = parsed as Record<string, unknown>;
    if (typeof startedAt !== 'number' || typeof seconds !== 'number' || typeof next !== 'number') {
      return null;
    }
    return { startedAt, seconds, next };
  } catch {
    return null;
  }
}

/**
 * Start and persist a rest before `next` — the one call a screen makes when a set
 * write lands. Storage and shape stay in this file so the countdown has a single
 * owner; the caller only says which set comes next.
 */
export function beginRest(sessionRef: string, next: number, now: number = Date.now()): RestState {
  const state = startRest(next, now);
  writeRest(sessionRef, state);
  return state;
}

/** Persist the rest, or clear it when the argument is null (skipped / finished). */
export function writeRest(ref: string, state: RestState | null): void {
  try {
    if (state === null) localStorage.removeItem(restKey(ref));
    else localStorage.setItem(restKey(ref), JSON.stringify(state));
  } catch {
    // storage disabled: the countdown still runs for this page's lifetime
  }
}
