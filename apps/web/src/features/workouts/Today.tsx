import type {
  SessionDoor,
  WorkoutDoorView,
  WorkoutTodayView,
  WorkoutWeekCellView,
} from '@healthforge/shared/schemas';
import { Link } from '@tanstack/react-router';
import { useRef } from 'react';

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
import { doorParamOf, type LogSearch } from './logSearch';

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

/** The search a door press hands the transitional logger. */
function doorSearch(door: WorkoutDoorView): LogSearch {
  const session = sessionKeyOf(door);
  return { door: doorParamOf(door.kind), ...(session === null ? {} : { session }) };
}

export function Today(): React.ReactElement {
  const view = trpc.workoutSessions.today.useQuery(undefined);
  const record = trpc.engagement.record.useMutation();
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
            <div className="tl-row">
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
            </div>
          ) : (
            doors.map((door) => (
              <Link
                // the read guarantees at most one door per kind; the session
                // half keeps the key unique if it ever did not
                key={`${door.kind}:${sessionKeyOf(door) ?? ''}`}
                to="/workouts/log"
                search={doorSearch(door)}
                className="tl-row tl-door"
                data-filled={door.kind === 'one-set' ? 'true' : undefined}
                onClick={() => choose(door)}
              >
                <Icon name={DOOR_ICON[door.kind]} />
                <span className="tl-door-order">{`0${DOOR_RANK[door.kind] + 1}`}</span>
                <span className="tl-label">{door.title}</span>
                <span className="tl-meta">{doorValue(door)}</span>
                <Icon name="chevron" className="tl-chevron" />
              </Link>
            ))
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
