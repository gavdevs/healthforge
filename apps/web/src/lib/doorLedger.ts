import type { SessionDoor } from '@healthforge/shared/schemas';

// One door_chosen per (session, door, local day). The door buttons live on a
// page that stays mounted, so a double click or a second press is the same
// choice being confirmed — recording it twice would inflate the week's
// doorCounts against a day that only entered the session once. A *different*
// door on the same session is a change of scope, not a repeat, so it keeps its
// own event: an owner who starts with one set and comes back for the full
// session is not hidden from the readout.
//
// The ledger is per browser day, not forever: the same door can be chosen again
// tomorrow. It holds door names and nothing else — no free text, no identifier.

/** localStorage key for the day's recorded door choices. */
export const DOOR_LEDGER_KEY = 'hf.workouts.doorChoices';

/** The minimum of the Storage API this needs; a jsdom or private-mode stub is fine. */
export type DoorLedgerStore = Pick<Storage, 'getItem' | 'setItem'>;

interface Ledger {
  /** the local day these keys belong to (YYYY-MM-DD) */
  date: string;
  /** `<session>|<door>` — the session key, or the door kind when no plan is attached */
  keys: string[];
}

/** The identity of one door choice: which session (or which plan-less door) and which door. */
export function doorKeyOf(sessionKey: string | null, kind: string, door: SessionDoor): string {
  return `${sessionKey ?? `no-session:${kind}`}|${door}`;
}

function defaultStore(): DoorLedgerStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // a blocked store (private mode, disabled cookies) is not an error here
    return null;
  }
}

/** The door keys already recorded on `date`; another day's ledger reads as empty. */
export function readDoorKeys(
  date: string,
  store: DoorLedgerStore | null = defaultStore(),
): Set<string> {
  if (store === null) return new Set();
  try {
    const raw = store.getItem(DOOR_LEDGER_KEY);
    if (raw === null) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return new Set();
    const { date: storedDate, keys } = parsed as Partial<Ledger>;
    if (storedDate !== date || !Array.isArray(keys)) return new Set();
    return new Set(keys.filter((key): key is string => typeof key === 'string'));
  } catch {
    // a corrupt ledger must not stop a door from opening
    return new Set();
  }
}

/** Record `key` as chosen on `date`, replacing another day's ledger. */
export function rememberDoorKey(
  date: string,
  key: string,
  store: DoorLedgerStore | null = defaultStore(),
): void {
  if (store === null) return;
  const keys = readDoorKeys(date, store);
  keys.add(key);
  try {
    store.setItem(DOOR_LEDGER_KEY, JSON.stringify({ date, keys: [...keys] } satisfies Ledger));
  } catch {
    // a full or read-only store costs one duplicate event on the next mount
  }
}
