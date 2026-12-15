import type {
  ExerciseView,
  ForceBasis,
  SessionDoor,
  WorkoutDoorView,
  WorkoutTodayFirstView,
  WorkoutTodayRecallView,
  WorkoutTodaySetView,
  WorkoutTodayView,
  WorkoutTodayWorkView,
  WorkoutWeekCellView,
} from '@healthforge/shared/schemas';
import { kgToLb } from '@healthforge/shared/utils';
import { Link, useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';

import { Icon, type IconName } from '../../components/workouts/Icon';
import { localToday } from '../../lib/dates';
import { doorKeyOf, readDoorKeys, rememberDoorKey } from '../../lib/doorLedger';
import { trpc } from '../../lib/trpc';
import {
  bandWorkLine,
  copy,
  dayStamp,
  doorMeta,
  equipmentMeta,
  estimatedMinutes,
  exerciseHistoryLine,
  feltCalibrationLine,
  forceIntervalLine,
  historyMeta,
  lapseLine,
  lastSetLine,
  meanForceLine,
  measuredMinutes,
  quotedNote,
  resumeRow,
  setCountsLine,
  setupLine,
  showingLine,
  strokeLine,
  UNKNOWN_DURATION,
  workInLbf,
} from './copy';
import { doorParamOf, mintSessionRef, openInputFor } from './openSession';

/**
 * Today (`/workouts`) — the chooser, information first (§5.1, §6).
 *
 * The owner's ruling on the rebuilt surface (2026-12-14) is that a first paint
 * carrying no values is a failure: "no information unless I click in, and then,
 * if I click in, it's all the information" is the far end of the same mistake as
 * the old wall of prose. The rule here is **progressive disclosure, never
 * progressive withholding**:
 *
 * - each door states the movement it opens with, the rig that movement was last
 *   set up in, and what that set actually was — a door that says only
 *   "B — Pull · 15 min" is a label, not information;
 * - the week strip names the plan's session on each day it has one, and the
 *   session on record where the day has one;
 * - the day's band work and effort are visible rows with their `est.` intact;
 * - everything deeper is a `<details>`, and **every summary line carries real
 *   values** — a chevron with a bare noun is a bug — and a section with nothing
 *   to say says so in its own summary instead of opening onto emptiness.
 *
 * The if–then row and the "Start here" heading are gone from the surface (owner
 * decision, same day): the plan is the plan, and the strip already states what it
 * holds. There is no chart, no streak, no percentage and no spinner: a loading
 * screen is three skeleton rows at the final height, and an error is one row that
 * is its own retry.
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

/** Why a band set has no interval, in the owner's words — never a silent dash. */
const NO_ESTIMATE: Record<ForceBasis, string> = {
  complete: '',
  rom_missing: copy.todayNoEstimateRom,
  spec_missing: copy.todayNoEstimateSpec,
  model_missing: copy.todayNoEstimateModel,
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

/**
 * `B — Pull` — the plan's session, else what that day actually recorded, else
 * nothing: the cell's mark is already the absence, and two dashes in one cell
 * would be noise rather than information.
 */
function cellTitle(cell: WorkoutWeekCellView): string | null {
  return cell.planned ?? cell.recorded;
}

/** A set's load in words: the band stack, or the mass in pounds. */
function loadWords(set: WorkoutTodaySetView): string | null {
  if (set.bands.length > 0) {
    return `${set.bands.join(' + ')} ${set.doubled ? 'doubled' : 'single'}`;
  }
  if (set.kg === null) return null;
  return `${Math.round(kgToLb(set.kg) * 10) / 10} lb`;
}

/** The tail of a `last:` line: the load, the estimate, the stroke it used. */
function recallTail(set: WorkoutTodayRecallView): string[] {
  const parts: string[] = [];
  const load = loadWords(set);
  if (load !== null) parts.push(load);
  if (set.force !== null) {
    parts.push(meanForceLine((set.force.loN + set.force.hiN) / 2));
    const stroke = strokeLine(set.romMm);
    if (stroke !== null) parts.push(stroke);
  } else if (set.forceBasis !== null) {
    parts.push(NO_ESTIMATE[set.forceBasis]);
  }
  return parts;
}

/** `Z Press · White single, longways, bar, 2 spacers` — the movement and its rig. */
function movementLine(first: WorkoutTodayFirstView): string {
  const last = first.last;
  const setup =
    last === null
      ? null
      : setupLine(last.bands, last.doubled, last.orientation, last.attachmentSummary, last.spacers);
  return setup === null ? first.name : `${first.name} · ${setup}`;
}

/** A door's own information lines: never a bare label, never a paragraph. */
function doorLines(door: WorkoutDoorView): string[] {
  if (door.first !== null) {
    return [
      movementLine(door.first),
      door.first.last === null
        ? copy.todayNeverDone
        : lastSetLine(door.first.last.reps ?? 0, recallTail(door.first.last)),
    ];
  }
  if (door.last !== null) {
    return [`${door.last.exercise} · ${lastSetLine(door.last.reps ?? 0, recallTail(door.last))}`];
  }
  return [];
}

/** The band-work row's value; the reason stands in where no total can exist. */
function bandWorkValue(work: WorkoutTodayWorkView): string {
  if (work.setsWithBands === 0) return copy.todayNoBands;
  return bandWorkLine(work.setsWithBands, work.workJ, work.meanForceN);
}

/** Felt against the modelled load, on felt's own scale: Δ is calibration. */
function effortDelta(work: WorkoutTodayWorkView): number | null {
  if (work.feltRpe === null || work.loadIndex === null) return null;
  return Math.round((work.feltRpe - work.loadIndex) * 10) / 10;
}

/** The force accordion's summary: the interval and the work, or why there is none. */
function forceSummary(work: WorkoutTodayWorkView): string {
  if (work.forceLoN !== null && work.forceHiN !== null) {
    return forceIntervalLine(work.forceLoN, work.forceHiN, work.workJ);
  }
  const missing = work.sets.find((set) => set.forceBasis !== null && set.forceBasis !== 'complete');
  return missing?.forceBasis == null ? copy.todayNoBands : NO_ESTIMATE[missing.forceBasis];
}

/** A logged or skipped set's own line: what it was, on what rig, for how many reps. */
function SetLine({ set }: { set: WorkoutTodaySetView }): React.ReactElement {
  const setup = setupLine(
    set.bands,
    set.doubled,
    set.orientation,
    set.attachmentSummary,
    set.spacers,
  );
  return (
    <div className="tl-row">
      <span className="tl-meta">{set.position + 1}</span>
      <span className="tl-label">{set.exercise}</span>
      <span className="tl-meta">{setup ?? loadWords(set) ?? UNKNOWN_DURATION}</span>
      <span className="tl-value">
        {set.state === 'skipped'
          ? copy.sessionSkipped
          : `${set.reps ?? 0} reps${set.rir === null ? '' : ` · ${set.rir} RIR`}`}
      </span>
    </div>
  );
}

/** A band set's force line: the interval, the work, and the stroke it came from. */
function ForceLine({ set }: { set: WorkoutTodaySetView }): React.ReactElement {
  const stroke = strokeLine(set.romMm);
  const estimate =
    set.force === null
      ? set.forceBasis === null
        ? copy.todayNoBands
        : NO_ESTIMATE[set.forceBasis]
      : forceIntervalLine(set.force.loN, set.force.hiN, set.force.workJ);
  return (
    <div className="tl-row">
      <span className="tl-meta">{set.position + 1}</span>
      <span className="tl-label">
        {stroke === null ? set.exercise : `${set.exercise} · ${stroke}`}
      </span>
      <span className="tl-value">{estimate}</span>
    </div>
  );
}

/** One recalled performance: the day, its rig and the reps. */
function PerformanceLine({ set }: { set: WorkoutTodayRecallView }): React.ReactElement {
  const tail = recallTail(set);
  return (
    <div className="tl-row">
      <span className="tl-meta">{dayStamp(set.date)}</span>
      <span className="tl-label">{set.exercise}</span>
      <span className="tl-meta">{tail.join(' · ') || UNKNOWN_DURATION}</span>
      <span className="tl-value">{`${set.reps ?? 0} reps`}</span>
    </div>
  );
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

  const resume = data?.resume ?? null;
  const doors = [...(data?.doors ?? [])]
    .sort((a, b) => DOOR_RANK[a.kind] - DOOR_RANK[b.kind])
    .slice(0, 3);
  const work = data?.work ?? null;
  const first = doors.find((door) => door.first !== null)?.first ?? null;
  const delta = work === null ? null : effortDelta(work);

  /**
   * A door with a planned slot opens a real session and goes to it (§5.1 → §5.2).
   * The ref is minted here — it is the identity the phone resumes by — and the
   * server copies the plan's own prescription, so no movement is chosen on web.
   * A second press while opening is ignored, so a double tap cannot mint two
   * sessions on one slot.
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

  /**
   * The one-set door's movement: a free session (§8.2 — `title 'One set'`, no plan
   * slot) seeded with the chosen library row and its one set, then the session
   * screen. The ref is minted here for the same reason a planned door mints one:
   * it is the identity the phone resumes by. The old logger that used to answer
   * "which movement?" is gone (W12), so the door asks it here instead.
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
            <>
              <h2 className="tl-t11">{copy.todayNextHeading}</h2>
              {doors.map((door) => (
                <div key={`${door.kind}:${sessionKeyOf(door) ?? ''}`} className="tl-door-block">
                  <button
                    type="button"
                    // the read guarantees at most one door per kind; the session
                    // half keeps the key unique if it ever did not
                    className="tl-row tl-door"
                    data-kind={door.kind}
                    data-filled={door.kind === 'one-set' ? 'true' : undefined}
                    disabled={opening}
                    onClick={() => {
                      choose(door);
                      // a door with a planned slot opens its session (§5.2); the
                      // one without one asks which movement first — the logger
                      // that used to answer that question is gone (W12)
                      if (sessionKeyOf(door) === null) setPicking(true);
                      else startSession(door);
                    }}
                  >
                    <Icon name={DOOR_ICON[door.kind]} />
                    <span className="tl-door-order">{`0${DOOR_RANK[door.kind] + 1}`}</span>
                    <span className="tl-label">{door.title}</span>
                    <span className="tl-meta">{doorValue(door)}</span>
                    <Icon name="chevron" className="tl-chevron" />
                  </button>
                  {/* open or closed, a door carries its own values: a label
                      alone is the failure this surface exists to fix */}
                  {doorLines(door).map((line) => (
                    <p key={line} className="tl-sub">
                      {line}
                    </p>
                  ))}
                </div>
              ))}
            </>
          )}

          <ul className="tl-week" aria-label={copy.todayWeekLabel}>
            {data.week.map((cell) => (
              <li
                key={cell.date}
                className="tl-week-cell"
                data-state={cell.state}
                aria-label={[`${cell.weekday} ${cell.date}`, stateWord(cell.state), cellTitle(cell)]
                  .filter((part) => part !== null)
                  .join(' · ')}
              >
                <span className="tl-week-day">{cell.weekday}</span>
                <span className="tl-week-mark" aria-hidden="true">
                  {MARK[cell.state]}
                </span>
                {cellTitle(cell) !== null && (
                  <span className="tl-week-title">{cellTitle(cell)}</span>
                )}
              </li>
            ))}
          </ul>
          <p className="tl-t13">{copy.todayWeekLegend}</p>

          {work !== null && (
            <>
              <div className="tl-rule" />

              <div className="tl-row">
                <Icon name="band" />
                <span className="tl-label">{copy.todayBandWorkRow}</span>
                <span className="tl-meta">
                  {work.date === data.date ? copy.todayWorkToday : dayStamp(work.date)}
                </span>
                <span className="tl-value tl-figures">{bandWorkValue(work)}</span>
              </div>

              <div className="tl-row">
                <Icon name="check" />
                <span className="tl-label">{copy.todayEffortRow}</span>
                <span className="tl-meta">
                  {work.feltRpe === null
                    ? copy.todayNoFelt
                    : feltCalibrationLine(work.feltRpe, delta)}
                </span>
                <span className="tl-value">
                  {work.meanForceN === null ? copy.todayNoBands : meanForceLine(work.meanForceN)}
                </span>
              </div>

              <details className="tl-fold">
                <summary className="tl-fold-head">
                  <span className="tl-fold-mark" aria-hidden="true" />
                  <span className="tl-label">{copy.todayPerSetHeading}</span>
                  <span className="tl-fold-facts">
                    {setCountsLine(work.setsLogged, work.setsWithBands, work.setsSkipped)}
                  </span>
                </summary>
                <div className="tl-fold-body">
                  {work.sets.length === 0 ? (
                    <p className="tl-t13">{copy.todayNoSets}</p>
                  ) : (
                    work.sets.map((set) => (
                      <SetLine key={`${set.exercisePosition}:${set.position}`} set={set} />
                    ))
                  )}
                </div>
              </details>

              <details className="tl-fold">
                <summary className="tl-fold-head">
                  <span className="tl-fold-mark" aria-hidden="true" />
                  <span className="tl-label">{copy.todayForceHeading}</span>
                  <span className="tl-fold-facts">{forceSummary(work)}</span>
                </summary>
                <div className="tl-fold-body">
                  {work.setsWithBands === 0 ? (
                    <p className="tl-t13">{copy.todayNoBands}</p>
                  ) : (
                    work.sets
                      .filter((set) => set.bands.length > 0)
                      .map((set) => (
                        <ForceLine key={`${set.exercisePosition}:${set.position}`} set={set} />
                      ))
                  )}
                  {work.workJ !== null && (
                    <p className="tl-t13">{`est. ${workInLbf(work.workJ)} this session`}</p>
                  )}
                </div>
              </details>

              <details className="tl-fold">
                <summary className="tl-fold-head">
                  <span className="tl-fold-mark" aria-hidden="true" />
                  <span className="tl-label">{copy.todayExerciseHistoryHeading}</span>
                  <span className="tl-fold-facts">
                    {first === null
                      ? copy.todayNoMovement
                      : exerciseHistoryLine(first.name, first.sessions, first.bestReps)}
                  </span>
                </summary>
                <div className="tl-fold-body">
                  {first === null || first.recent.length === 0 ? (
                    <p className="tl-t13">{copy.todayNeverDone}</p>
                  ) : (
                    first.recent.map((performance) => (
                      <PerformanceLine
                        key={`${performance.sessionRef}:${performance.position}`}
                        set={performance}
                      />
                    ))
                  )}
                </div>
              </details>

              <details className="tl-fold">
                <summary className="tl-fold-head">
                  <span className="tl-fold-mark" aria-hidden="true" />
                  <span className="tl-label">{copy.todayNoteHeading}</span>
                  <span className="tl-fold-facts">
                    {work.notes === null
                      ? copy.todayNoNote
                      : `${dayStamp(work.date)} · ${quotedNote(work.notes)}`}
                  </span>
                </summary>
                <div className="tl-fold-body">
                  <p className="tl-t15">
                    {work.notes === null
                      ? copy.todayNoNote
                      : `${quotedNote(work.notes)} · ${dayStamp(work.date)}`}
                  </p>
                </div>
              </details>
            </>
          )}

          <div className="tl-rule" />

          <Link to="/workouts/history" className="tl-row">
            <Icon name="timer" />
            <span className="tl-label">{copy.todayHistoryRow}</span>
            <span className="tl-meta">{historyMeta(data.sessionCount, data.lastSessionDate)}</span>
            <Icon name="chevron" className="tl-chevron" />
          </Link>
          <Link to="/workouts/equipment" className="tl-row">
            <Icon name="gear" />
            <span className="tl-label">{copy.todayEquipmentRow}</span>
            <span className="tl-meta">
              {equipmentMeta(data.equipment.bands, data.equipment.plates, data.equipment.used)}
            </span>
            <Icon name="chevron" className="tl-chevron" />
          </Link>
        </>
      )}
    </section>
  );
}
