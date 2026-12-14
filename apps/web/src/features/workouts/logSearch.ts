import type { SessionDoor } from '@healthforge/shared/schemas';

// The transitional bridge between the rebuilt Today and the old logger: a door
// press has to carry *which* door it offered, because the log page prefills the
// form to that door's own scope. W6 repoints the doors at
// `/workouts/session/$ref` and W12 deletes `/workouts/log`, so this module is
// the whole of the old page's search contract — two optional fields and a
// validator that refuses anything else.

/** What a door offers the transitional logger; the same mapping the old page used. */
const DOOR_PARAM: Record<'one-set' | 'planned' | 'finisher', SessionDoor> = {
  'one-set': 'one_set',
  planned: 'planned',
  finisher: 'plan_plus_finisher',
};

/** The search the transitional log route accepts: a door and the session it opens. */
export interface LogSearch {
  door?: SessionDoor;
  session?: string;
}

/** The engagement door a door press records and the logger prefills from. */
export function doorParamOf(kind: 'one-set' | 'planned' | 'finisher'): SessionDoor {
  return DOOR_PARAM[kind];
}

/** The three doors the logger understands — a static membership table, not a set. */
const DOORS: Record<SessionDoor, true> = {
  one_set: true,
  planned: true,
  plan_plus_finisher: true,
};

function isDoor(value: string): value is SessionDoor {
  return value in DOORS;
}

/**
 * Anything the browser hands us, reduced to the two fields the logger uses. A
 * value it cannot use is dropped rather than passed on: the logger would take a
 * bad door and prefill a scope nobody offered.
 */
export function validateLogSearch(search: Record<string, unknown>): LogSearch {
  const door = typeof search.door === 'string' && isDoor(search.door) ? search.door : undefined;
  const session =
    typeof search.session === 'string' && /^\d+:\d+$/.test(search.session)
      ? search.session
      : undefined;
  return { ...(door !== undefined ? { door } : {}), ...(session !== undefined ? { session } : {}) };
}
