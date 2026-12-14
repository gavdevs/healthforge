// The session screen — `/workouts/session/$ref` (§5.2).
//
// One question: *what is next?* So the screen is a header with a real clock, the
// rest block only while resting, the exercise rows with their set rows, the NEXT
// set marked and reachable, and a close block at the foot. Nothing else competes:
// no chart, no plan authoring, no history.
//
// Why it is an own address rather than a region of `/workouts`: a half-finished
// session needs somewhere to live that a reload, the phone and Coach can all
// return to. That is the one IA change the plan calls its most important (§5), and
// it is what makes this card's acceptance line testable at all — the *session* is
// read back by `ref`, the *sets* are read back from the tables, and a set whose
// write has not been confirmed is read back from this browser (§8.4's `kept here`).
//
// The rules the screen keeps, all of them from the plan and none of them style:
//
// - a saved set is marked saved only after the server confirms it; until then the
//   row says `kept here`, and a failed write is red on its own row — never a
//   toast, never silent (§5.2, §6);
// - the estimate line prints the stored interval or the stored reason, and never a
//   number without a basis (§5.3);
// - the rest block names the next set instead of counting abstractly, and is the
//   only amber thing on the screen (§5.2);
// - durations are honest: measured when there are three, `est.` below that, and
//   nothing at all when the estimate has already run out (§5.4);
// - one primary action: the row that says NEXT (§5.2).

import type {
  ForceBasis,
  WorkoutExerciseView,
  WorkoutSessionTreeView,
  WorkoutSetForceView,
} from '@healthforge/shared/schemas';
import { Link, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Icon } from '../../components/workouts/Icon';
import { trpc } from '../../lib/trpc';
import {
  copy,
  elapsedClock,
  loggedSetRow,
  measuredMinutes,
  offlineLine,
  restBlock,
  restBlockNoReps,
  timeLeft,
} from './copy';
import { estimateText, storedEstimate } from './estimate';
import {
  adjustRest,
  isResting,
  type RestState,
  readRest,
  restRemaining,
  writeRest,
} from './restTimer';
import { nextFlat, sessionSets, setAtFlat } from './sessionAddress';
import { dropKept, type KeptSet, readKept } from './sessionDrafts';
import { minutesRemaining, sessionDuration } from './sessionDuration';
import { useNow } from './useNow';

/** The first integer in a prescription string: `'8–12'` → 8, `'45-60 s'` → 45. */
function firstNumber(text: string | null): number | null {
  if (text === null) return null;
  const match = /\d+/.exec(text);
  return match === null ? null : Number(match[0]);
}

/** `3 × 8 · White single` — an exercise row's prescription, assembled from what exists. */
function prescription(exercise: WorkoutExerciseView): string {
  const parts: string[] = [];
  if (exercise.targetSets !== null) {
    parts.push(
      exercise.targetReps === null
        ? `${exercise.targetSets} sets`
        : `${exercise.targetSets} × ${exercise.targetReps}`,
    );
  } else if (exercise.targetReps !== null) {
    parts.push(exercise.targetReps);
  }
  if (exercise.targetLoad !== null) parts.push(exercise.targetLoad);
  return parts.join(' · ');
}

/** The stored interval's own words, or the stored reason — never a silent blank. */
function setEstimateLine(row: {
  force: WorkoutSetForceView | null;
  forceBasis: ForceBasis | null;
}): string | null {
  return estimateText(storedEstimate(row.force, row.forceBasis));
}

/**
 * What a set row says, in the plan's order (§5.2): the reps, the load in words, the
 * reserve, then the estimate. `null` when the row has nothing recorded on it —
 * a pending set is `— not logged`, not a row of zeros.
 */
function setRowFacts(row: WorkoutSessionTreeView['exercises'][number]['sets'][number]): string {
  if (row.state === 'logged' && row.reps !== null) {
    return loggedSetRow(row.reps, row.bandSummary, row.rir);
  }
  if (row.state === 'skipped') return copy.sessionSkipped;
  return copy.sessionRowNotLogged;
}

export interface SessionScreenProps {
  /** the client-minted resume key from the route */
  readonly sessionRef: string;
}

export function SessionScreen({ sessionRef }: SessionScreenProps): React.ReactElement {
  const navigate = useNavigate();
  const now = useNow();
  const session = trpc.workoutSessions.session.useQuery({ ref: sessionRef });
  const history = trpc.workoutSessions.history.useQuery({ filter: 'complete', limit: 20 });
  const sendSet = trpc.workouts.sets.upsert.useMutation();
  const pause = trpc.workouts.sessions.pause.useMutation();
  const resume = trpc.workouts.sessions.resume.useMutation();
  const close = trpc.workouts.sessions.close.useMutation();

  const [kept, setKept] = useState<KeptSet[]>(() => readKept(sessionRef));
  const [failed, setFailed] = useState<ReadonlyArray<number>>([]);
  const [rest, setRest] = useState<RestState | null>(() => readRest(sessionRef));
  const [felt, setFelt] = useState<number | null>(null);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  /** one retry per held set per visit — a draft that keeps failing must not spin */
  const attempted = useRef<Set<number>>(new Set());
  const sendSetRef = useRef(sendSet);
  sendSetRef.current = sendSet;

  const data = session.data;

  // The held sets go out again, in the order they were taken, as soon as the
  // session is readable. This is the other half of "survives a reload": the rows
  // come back from the server, and the writes that never landed are retried from
  // here without the owner having to press anything.
  useEffect(() => {
    if (data === undefined || kept.length === 0) return;
    const pending = kept.filter((entry) => !attempted.current.has(entry.flat));
    if (pending.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const entry of pending) {
        attempted.current.add(entry.flat);
        try {
          await sendSetRef.current.mutateAsync({ ref: sessionRef, ...entry.payload });
        } catch {
          if (!cancelled) setFailed((prev) => [...prev, entry.flat]);
          return;
        }
        if (cancelled) return;
        setKept(dropKept(sessionRef, entry.flat));
      }
      if (!cancelled) await session.refetch();
    })();
    return () => {
      cancelled = true;
    };
  }, [data, kept, sessionRef, session]);

  // §6's offline line: the page keeps its shape, and the one thing that changes is
  // the note that says the sets are still here. A browser that knows it is offline
  // says so once; the rows say `kept here` for themselves either way.
  useEffect(() => {
    const update = (): void => setOnline(navigator.onLine !== false);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // The rest block is a countdown against the clock, so a finished one is cleared
  // rather than left showing `0:00` — the block exists only while resting.
  useEffect(() => {
    if (rest !== null && !isResting(rest, now)) {
      writeRest(sessionRef, null);
      setRest(null);
    }
  }, [rest, now, sessionRef]);

  const retry = useCallback(
    async (flat: number) => {
      const entry = readKept(sessionRef).find((candidate) => candidate.flat === flat);
      if (entry === undefined) return;
      try {
        await sendSet.mutateAsync({ ref: sessionRef, ...entry.payload });
        attempted.current.add(flat);
        setKept(dropKept(sessionRef, flat));
        setFailed((prev) => prev.filter((value) => value !== flat));
        await session.refetch();
      } catch {
        setFailed((prev) => (prev.includes(flat) ? prev : [...prev, flat]));
      }
    },
    [sendSet, session, sessionRef],
  );

  if (session.isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <div className="tl-skeleton" />
        <div className="tl-skeleton" />
        <div className="tl-skeleton" />
      </div>
    );
  }

  if (session.isError || data === undefined || data === null) {
    return (
      <button type="button" className="tl-row" onClick={() => void session.refetch()}>
        <Icon name="alert" />
        <span className="tl-label">{copy.sessionError}</span>
      </button>
    );
  }

  const sets = sessionSets(data);
  const next = nextFlat(data);
  const setsTotal = sets.length;
  const elapsedSeconds =
    data.startedAt === null ? 0 : Math.max(0, Math.floor((now - data.startedAt) / 1000));
  const elapsedMin = elapsedSeconds / 60;
  const total = sessionDuration(history.data, data.title, setsTotal);
  const left = minutesRemaining(total, elapsedMin);
  const keptFlats = new Set(kept.map((entry) => entry.flat));
  const restSlot = rest === null ? null : setAtFlat(data, rest.next);
  const finish = (): void => {
    close.mutate(
      { ref: sessionRef, version: data.version, feltRpe: felt },
      { onSuccess: () => void navigate({ to: '/workouts' }) },
    );
  };

  return (
    <div className="flex flex-col">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <Link to="/workouts" className="tl-t13">
          ‹ {copy.sessionBack}
        </Link>
        <h1 className="tl-t19">{data.title}</h1>
        <p className="tl-value">
          {data.status === 'complete' && data.durationMin !== null ? (
            measuredMinutes(data.durationMin)
          ) : (
            <>
              <span className="tl-meta">{copy.sessionElapsedLabel}</span>{' '}
              {elapsedClock(elapsedSeconds)}
              {left === null ? null : ` · ${timeLeft(left.minutes, left.basis)}`}
            </>
          )}
        </p>
      </header>

      {!online && kept.length > 0 ? <p className="tl-t13">{offlineLine(kept.length)}</p> : null}

      {rest !== null && restSlot !== null ? (
        <div className="tl-row" data-rest>
          <Icon name="timer" />
          <span className="tl-label">
            {(() => {
              const reps = firstNumber(restSlot.exercise.targetReps);
              const remaining = elapsedClock(restRemaining(rest, now));
              return reps === null
                ? restBlockNoReps(remaining, restSlot.ref.setPosition + 1)
                : restBlock(remaining, restSlot.ref.setPosition + 1, reps);
            })()}
          </span>
          <button
            type="button"
            className="tl-step"
            aria-label={copy.sessionRestShrink}
            onClick={() => {
              const nextRest = adjustRest(rest, -15, now);
              writeRest(sessionRef, nextRest);
              setRest(nextRest);
            }}
          >
            −
          </button>
          <button
            type="button"
            className="tl-step"
            aria-label={copy.sessionRestExtend}
            onClick={() => {
              const nextRest = adjustRest(rest, 15, now);
              writeRest(sessionRef, nextRest);
              setRest(nextRest);
            }}
          >
            +
          </button>
          <button
            type="button"
            className="tl-t13"
            onClick={() => {
              writeRest(sessionRef, null);
              setRest(null);
            }}
          >
            {copy.sessionRestSkip}
          </button>
        </div>
      ) : null}

      {data.setsLogged === 0 ? <p className="tl-statement">{copy.sessionEmpty}</p> : null}

      <div className="flex flex-col">
        {data.exercises.map((exercise) => (
          <section key={exercise.position} className="flex flex-col">
            <div className="tl-row">
              <Icon name="exercise" />
              <span className="tl-label">{exercise.name}</span>
              <span className="tl-meta">{prescription(exercise)}</span>
              <span className="tl-value">
                {exercise.setsLogged}/{exercise.setsTotal}
              </span>
            </div>
            {exercise.sets.map((row) => {
              const flat = sets.findIndex(
                (entry) =>
                  entry.exercisePosition === exercise.position &&
                  entry.setPosition === row.position,
              );
              const isNext = flat === next;
              const isKept = keptFlats.has(flat);
              const isFailed = failed.includes(flat);
              const estimate = setEstimateLine(row);
              const facts = setRowFacts(row);
              const accessibility = `set ${flat + 1}, ${facts}${estimate === null ? '' : `, ${estimate}`}`;

              if (isNext) {
                const prescribed = firstNumber(exercise.targetReps);
                const nextFacts = `set ${flat + 1} · ${
                  prescribed === null ? copy.sessionRowNotLogged : `${prescribed} reps`
                }`;
                return (
                  <Link
                    key={row.position}
                    to="/workouts/session/$ref/set/$position"
                    params={{ ref: sessionRef, position: String(flat) }}
                    className="tl-row"
                    data-next
                    aria-label={`set ${flat + 1}, ${copy.sessionNext}`}
                  >
                    <Icon name="set-one" />
                    <span className="tl-label">{copy.sessionNext}</span>
                    {/* the NEXT row answers "which set, how many reps" — the
                        prescription, not the pending row's own emptiness */}
                    <span className="tl-meta">{nextFacts}</span>
                    <span className="tl-value">{copy.sessionLog}</span>
                    <Icon name="chevron" className="tl-chevron" />
                  </Link>
                );
              }

              if (isFailed) {
                return (
                  <button
                    key={row.position}
                    type="button"
                    className="tl-row"
                    data-state="failed"
                    aria-label={`set ${flat + 1}, ${copy.sessionNotSaved}`}
                    onClick={() => void retry(flat)}
                  >
                    <Icon name="alert" />
                    <span className="tl-label">{copy.sessionNotSaved}</span>
                    <span className="tl-meta">{facts}</span>
                  </button>
                );
              }

              return (
                <Link
                  key={row.position}
                  to="/workouts/session/$ref/set/$position"
                  params={{ ref: sessionRef, position: String(flat) }}
                  className="tl-row"
                  data-state={isKept ? 'kept' : undefined}
                  aria-label={accessibility}
                >
                  <Icon name={row.state === 'logged' ? 'check' : 'set-one'} />
                  <span className="tl-label">
                    <span className="tl-meta">{flat + 1}</span> ·{' '}
                    {isKept ? `${facts} · ${copy.sessionKeptHere}` : facts}
                  </span>
                  <span className="tl-value">{estimate}</span>
                  <Icon name="chevron" className="tl-chevron" />
                </Link>
              );
            })}
          </section>
        ))}
      </div>

      <div className="tl-rule" />

      <section className="flex flex-col gap-2">
        <h2 className="tl-heading">{copy.sessionCloseHeading}</h2>
        <p className="tl-t13">{copy.sessionCloseHint}</p>
        <div className="tl-row">
          <Icon name="session" />
          <span className="tl-label">{copy.setRpeHeading}</span>
          <button
            type="button"
            className="tl-step"
            aria-label="lower the felt effort"
            onClick={() => setFelt((value) => Math.max(0, (value ?? 0) - 1))}
          >
            −
          </button>
          <span className="tl-value">{felt === null ? '—' : felt}</span>
          <button
            type="button"
            className="tl-step"
            aria-label="raise the felt effort"
            onClick={() => setFelt((value) => Math.min(10, (value ?? -1) + 1))}
          >
            +
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {data.status === 'paused' ? (
            <button
              type="button"
              className="tl-field tl-t13"
              onClick={() => resume.mutate({ ref: sessionRef, version: data.version })}
            >
              {copy.todayResumeLabel}
            </button>
          ) : (
            <button
              type="button"
              className="tl-field tl-t13"
              onClick={() => pause.mutate({ ref: sessionRef, version: data.version })}
            >
              {copy.sessionPause}
            </button>
          )}
          <button type="button" className="tl-field" onClick={finish}>
            {copy.sessionFinish}
          </button>
        </div>
      </section>
    </div>
  );
}
