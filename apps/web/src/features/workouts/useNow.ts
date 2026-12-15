// A clock that ticks, for the two places the rebuild shows a real one: the
// session's elapsed time and the rest countdown (§5.2).
//
// It is a hook rather than a timer inside each component for one reason: a
// countdown and an elapsed clock on the same screen must advance on the same
// beat, or the rest block and the header disagree by a second and the owner sees
// a clock that stutters. `Date.now()` is the source of both, so a sleeping tab
// that wakes up is right immediately — the interval only decides when the value
// is re-read, never what it is.

import { useEffect, useState } from 'react';

/** How often the clock behind the elapsed time and the rest block re-reads itself. */
export const CLOCK_TICK_MS = 1_000;

export function useNow(intervalMs: number = CLOCK_TICK_MS): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);

  return now;
}
