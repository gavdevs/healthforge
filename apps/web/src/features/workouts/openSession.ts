// Opening a session from a door (§5.1 → §5.2).
//
// A door press is a write: the session has to exist before `/workouts/session/$ref`
// can be read back, and the ref is minted here, by the client, exactly as the phone
// mints it (`mintWorkoutRef`) — the ref is the identity both surfaces resume by, so
// it is the caller's to create and the server never invents one.
//
// A door that carries a planned slot opens on the plan's own prescription: the
// server copies the plan session's exercises when `exercises` is absent, which is
// why the web does not have to know the movement list. The one-set door has no slot
// and no prescription (`WorkoutDoorView.exercises` is null), so it cannot be opened
// from here without a movement picker; it keeps the transitional logger until that
// picker exists (W12 retires the logger, a later card brings the picker).

import type { SessionDoor, SessionOpenInput, WorkoutDoorView } from '@healthforge/shared/schemas';

/** A fresh session key: 32 hex characters, the phone's own shape and alphabet. */
export function mintSessionRef(): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : // jsdom and older browsers: the shape matters, not the version
        'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = Math.floor(Math.random() * 16);
          return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
        });
  return uuid.replaceAll('-', '').toLowerCase();
}

/**
 * The body that opens `door`, or null when the door has nothing to open with.
 *
 * Only a planned slot can be turned into a session without further choices: the
 * other doors need a movement (one-set) or carry no prescription at all (finisher).
 */
export function openInputFor(
  door: WorkoutDoorView,
  { today, planId, ref = mintSessionRef() }: { today: string; planId: number; ref?: string },
): SessionOpenInput | null {
  if (door.weekIndex === null || door.sessionIndex === null) return null;
  return {
    ref,
    date: today,
    title: door.title,
    plan: { planId, weekIndex: door.weekIndex, sessionIndex: door.sessionIndex },
  };
}

/**
 * The engagement door a press records (`engagement.record`, kind
 * `door_chosen`) — the old logger read the same mapping from its search params,
 * which W12 deleted with the page.
 */
const DOOR_PARAM: Record<WorkoutDoorView['kind'], SessionDoor> = {
  'one-set': 'one_set',
  planned: 'planned',
  finisher: 'plan_plus_finisher',
};

export function doorParamOf(kind: WorkoutDoorView['kind']): SessionDoor {
  return DOOR_PARAM[kind];
}
