import type {
  ExerciseView,
  SessionDoor,
  WorkoutDoorView,
  WorkoutTodayView,
  WorkoutWeekCellView,
} from '@healthforge/shared/schemas';
import { Link, useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';

import { Icon, type IconName } from '../../components/workouts/Icon';
import { localToday } from '../../lib/dates';
import { doorKeyOf, readDoorKeys, rememberDoorKey } from '../../lib/doorLedger';
import { trpc } from '../../lib/trpc';
import {
  copy,
  dayStamp,
  doorMeta,
  equipmentMeta,
  estimatedMinutes,
  ifThenRow,
  lapseLine,
  measuredMinutes,
  resumeRow,
  sessionsMeta,
  showingLine,
  UNKNOWN_DURATION,
} from './copy';
import { doorParamOf, mintSessionRef, openInputFor } from './openSession';

/**
 * Today (`/workouts`) — the chooser (§5.1, §6).
 *
 * One decision, in one place: three doors (smallest first, only the first
 * filled), or the resume row while a session is open. Below it the week is a row
 * of marks — ● recorded, ○ today, — nothing — with no verdict anywhere; then the
 * if–then hint, then the two footer rows. There is no chart, no streak, no
 * percentage and no spinner: a loading screen is three skeleton rows at the
 * final height, and an error is one row that is its own retry.
 *
 * This lives under `features/workouts` rather than in the route file because the
 * token gate (§4.2, §9.4) polices that tree: every size, spacing step, rule and
 * corner here is a `tl-*` class from `tl-work.css`, and the gate fails the build
 * if one is invented inline.
 */

/** The glyph each door opens with; the closed icon set is Appendix B. */
const DOOR_ICON: Record<WorkoutDoorView['kind'], IconName> = {
  'one-set': 'set-one',
  planned: 'session',
  finisher: 'finisher',
};

/** The order is a property of the surface, not a promise from the read. */
const DOOR_RANK: Record<WorkoutDoorView['kind'], number> = {
  'one-set': 0,
  planned: 1,
  finisher: 2,
};

/** The one mark per week-cell state; the accessible name says the same in words. */
const MARK: Record<WorkoutWeekCellView['state'], string> = {
  recorded: '●',
  today: '○',
  nothing: '—',
};

/** `22:04` in the browser's local clock — the time a stale read states (§6). */
function clockOf(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** `7:3`, or null for a door with no planned slot (the one-set door). */
function sessionKeyOf(door: WorkoutDoorView): string | null {
  return door.weekIndex === null || door.sessionIndex === null
    ? null
    : `${door.weekIndex}:${door.sessionIndex}`;
}

/** The honest duration (§5.4), and the exercise count only where one exists. */
function doorValue(door: WorkoutDoorView): string {
  const duration =
    door.durationMin === null
      ? UNKNOWN_DURATION
      : door.durationBasis === 'measured'
        ? measuredMinutes(door.durationMin)
        : estimatedMinutes(door.durationMin);
  return door.kind === 'one-set' || door.exercises === null
    ? duration
    : doorMeta(duration, door.exercises);
}

/** The cell's state in words, for the accessible name — a fact, never a verdict. */
function stateWord(state: WorkoutWeekCellView['state']): string {
  switch (state) {
    case 'recorded':
      return copy.todayWeekRecorded;
    case 'today':
      return copy.todayWeekToday;
    case 'nothing':
      return copy.todayWeekNothing;
  }
}

/** The movement list's one metadata line: the families it trains. */
function familyMeta(exercise: ExerciseView): string {
  return exercise.families.join(' · ');
}

export function Today(): React.ReactElement {
  const view = trpc.workoutSessions.today.useQuery(undefined);
  const record = trpc.engagement.record.useMutation();
  const open = trpc.workouts.sessions.open.useMutation();
  const navigate = useNavigate();
  /** true while a door's session is being created — a second press is ignored */
  const [opening, setOpening] = useState(false);
  /** true while the one-set door is asking which movement */
  const [picking, setPicking] = useState(false);
  // the movement list is fetched only when the one-set door asks for it
  const library = trpc.exercises.list.useQuery({}, { enabled: picking });
  // the day's recorded door choices — seeded lazily on the first press, so a
  // visit without a press never touches the store (lib/doorLedger)
  const ledger = useRef<{ date: string; keys: Set<string> } | null>(null);

  /**
   * A door press records the door it offered, once per (session, door, local
   * day). The event never blocks navigation: the link is followed either way,
   * and a repeat press is the same choice being confirmed, not a second one.
   */
  const choose = (door: WorkoutDoorView): void => {
    const date = view.data?.date ?? localToday();
    const chosen: SessionDoor = doorParamOf(door.kind);
    const key = doorKeyOf(sessionKeyOf(door), door.kind, chosen);
    const seen =
      ledger.current?.date === date ? ledger.current : { date, keys: readDoorKeys(date) };
    ledger.current = seen;
    if (seen.keys.has(key)) return;
    seen.keys.add(key);
    rememberDoorKey(date, key);
    record.mutate({ device: 'web', at: Date.now(), kind: 'door_chosen', door: chosen });
  };

  const data: WorkoutTodayView | undefined = view.data;
  const loading = view.isLoading;
  const failed = data === undefined && !loading;
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const stale = data !== undefined && (view.isError || offline);

  /**
   * A door with a planned slot opens a real session and goes to it (§5.1 → §5.2).
   * The ref is minted here — it is the identity the phone resumes by — and the
   * server copies the plan's own prescription, so no movement is chosen on web.
   * A door with no slot (the one-set door) needs a picker and keeps the
   * transitional logger for now; a second press while opening is ignored, so a
   * double tap cannot mint two sessions on one slot.
   */
  const startSession = (door: WorkoutDoorView): void => {
    const planId = view.data?.plan?.id;
    if (planId === undefined || opening) return;
    const input = openInputFor(door, { today: view.data?.date ?? localToday(), planId });
    if (input === null) return;
    setOpening(true);
    open.mutate(input, {
      onSuccess: (session) => {
        void navigate({ to: '/workouts/session/$ref', params: { ref: session.ref } });
      },
      onError: () => setOpening(false),
    });
  };

  const resume = data?.resume ?? null;
  const doors = [...(data?.doors ?? [])]
    .sort((a, b) => DOOR_RANK[a.kind] - DOOR_RANK[b.kind])
    .slice(0, 3);

  /**
   * The one-set door's movement: a free session (§8.2 — `title 'One set'`, no plan
   * slot) seeded with the chosen library row and its one set, then the set screen.
   * The ref is minted here for the same reason a planned door mints one: it is the
   * identity the phone resumes by.
   */
  const startOneSet = (exercise: ExerciseView): void => {
    if (opening) return;
    setOpening(true);
    open.mutate(
      {
        ref: mintSessionRef(),
        date: view.data?.date ?? localToday(),
        title: copy.todayDoorOneSet,
        exercises: [{ position: 0, name: exercise.name, exerciseId: exercise.id, targetSets: 1 }],
      },
      {
        onSuccess: (session) => {
          void navigate({ to: '/workouts/session/$ref', params: { ref: session.ref } });
        },
        onError: () => setOpening(false),
      },
    );
  };

  return (
    <section aria-labelledby="today-title">
      <div className="flex items-baseline justify-between gap-3">
        <h1 id="today-title" className="tl-t-h1">
          {copy.todayTitle}
        </h1>
        {data !== undefined && <span className="tl-t13">{dayStamp(data.date)}</span>}
      </div>

      {stale && data !== undefined && (
        <p className="tl-t13">{showingLine(clockOf(view.dataUpdatedAt))}</p>
      )}

      {data?.lapse != null && (
        <p className="tl-statement">{lapseLine(data.lapse.days, dayStamp(data.lapse.date))}</p>
      )}

      {data?.empty === true && <p className="tl-statement">{copy.todayNoPlan}</p>}

      {loading && (
        <>
          <div className="tl-skeleton" aria-hidden="true" />
          <div className="tl-skeleton" aria-hidden="true" />
          <div className="tl-skeleton" aria-hidden="true" />
        </>
      )}

      {failed && (
        <button
          type="button"
          className="tl-row"
          data-state="failed"
          onClick={() => void view.refetch()}
        >
          <Icon name="alert" />
          <span className="tl-label">{copy.todayError}</span>
        </button>
      )}

      {!loading && data !== undefined && (
        <>
          {resume !== null ? (
            <Link
              to="/workouts/session/$ref"
              params={{ ref: resume.ref }}
              className="tl-row"
              data-filled="true"
            >
              <Icon name="session" />
              <span className="tl-label">
                {resumeRow(
                  resume.title,
                  resume.elapsedMin,
                  Math.min(resume.setsLogged + 1, Math.max(resume.setsTotal, 1)),
                  resume.setsTotal,
                )}
              </span>
              {resume.status === 'paused' ? (
                <span className="tl-meta">{copy.todayPaused}</span>
              ) : null}
              <Icon name="chevron" className="tl-chevron" />
            </Link>
          ) : picking ? (
            <>
              <p className="tl-heading">{copy.todayPickHeading}</p>
              <ul className="tl-list" aria-label={copy.todayPickLabel}>
                {(library.data ?? []).map((exercise) => (
                  <li key={exercise.id}>
                    <button
                      type="button"
                      className="tl-row tl-door"
                      disabled={opening}
                      onClick={() => startOneSet(exercise)}
                    >
                      <Icon name="set-one" />
                      <span className="tl-label">{exercise.name}</span>
                      <span className="tl-meta">{familyMeta(exercise)}</span>
                      <Icon name="chevron" className="tl-chevron" />
                    </button>
                  </li>
                ))}
              </ul>
              {library.isLoading && <p className="tl-t13">{copy.todayPickReading}</p>}
              {library.data !== undefined && library.data.length === 0 && (
                <p className="tl-t13">{copy.todayPickEmpty}</p>
              )}
              <button type="button" className="tl-row" onClick={() => setPicking(false)}>
                <span className="tl-label">{copy.todayPickCancel}</span>
              </button>
            </>
          ) : (
            doors.map((door) => {
              const key = `${door.kind}:${sessionKeyOf(door) ?? ''}`;
              const body = (
                <>
                  <Icon name={DOOR_ICON[door.kind]} />
                  <span className="tl-door-order">{`0${DOOR_RANK[door.kind] + 1}`}</span>
                  <span className="tl-label">{door.title}</span>
                  <span className="tl-meta">{doorValue(door)}</span>
                  <Icon name="chevron" className="tl-chevron" />
                </>
              );
              // a door with a planned slot opens the session screen (§5.2); the
              // one without one asks which movement first — the old logger that
              // used to answer that question is gone (W12)
              return sessionKeyOf(door) === null ? (
                <button
                  key={key}
                  type="button"
                  className="tl-row tl-door"
                  data-filled={door.kind === 'one-set' ? 'true' : undefined}
                  disabled={opening}
                  onClick={() => {
                    choose(door);
                    setPicking(true);
                  }}
                >
                  {body}
                </button>
              ) : (
                <button
                  key={key}
                  type="button"
                  className="tl-row tl-door"
                  disabled={opening}
                  onClick={() => {
                    choose(door);
                    startSession(door);
                  }}
                >
                  {body}
                </button>
              );
            })
          )}

          <ul className="tl-week" aria-label={copy.todayWeekLabel}>
            {data.week.map((cell) => (
              <li
                key={cell.date}
                className="tl-week-cell"
                data-state={cell.state}
                aria-label={`${cell.weekday} ${cell.date} · ${stateWord(cell.state)}`}
              >
                <span className="tl-week-day">{cell.weekday}</span>
                <span className="tl-week-mark" aria-hidden="true">
                  {MARK[cell.state]}
                </span>
              </li>
            ))}
          </ul>
          <p className="tl-t13">{copy.todayWeekLegend}</p>

          {data.ifThen !== null && (
            <div className="tl-row">
              <Icon name="session" />
              <span className="tl-label">
                {ifThenRow(`${data.ifThen.weekday} morning`, data.ifThen.title)}
              </span>
              <Link to="/plans" className="tl-meta">
                {copy.todayIfThenChange} ›
              </Link>
            </div>
          )}

          <div className="tl-rule" />

          <Link to="/workouts/history" className="tl-row">
            <Icon name="timer" />
            <span className="tl-label">{copy.todayHistoryRow}</span>
            <span className="tl-meta">{sessionsMeta(data.sessionCount)}</span>
            <Icon name="chevron" className="tl-chevron" />
          </Link>
          <Link to="/workouts/equipment" className="tl-row">
            <Icon name="gear" />
            <span className="tl-label">{copy.todayEquipmentRow}</span>
            <span className="tl-meta">
              {equipmentMeta(data.equipment.bands, data.equipment.plates)}
            </span>
            <Icon name="chevron" className="tl-chevron" />
          </Link>
        </>
      )}
    </section>
  );
}
