import type { WorkoutLogView } from '@healthforge/shared/schemas';
import { formatNumber } from '@healthforge/shared/utils';
import { Link } from '@tanstack/react-router';
import { localToday } from '../../lib/dates';
import { lbfLabel } from '../../lib/imperial';
import { trpc } from '../../lib/trpc';
import {
  bandTrend,
  buildDoors,
  ifThenRows,
  lapseNotice,
  longDateLabel,
  planLine,
  type TodayDoor,
  todaysSession,
  totalSets,
  weekCells,
} from '../../lib/workoutToday';

const WEEK_STATE_LABEL: Record<string, string> = {
  recorded: 'recorded',
  gap: 'no log yet',
  today: 'today',
  ahead: 'ahead',
  rest: 'rest',
};

/**
 * Today (/workouts): the three doors as the first content block, the lapse
 * stated once above them, the week drawn as the plan, the if–then rows printed
 * verbatim, and the band-work trend against the owner's own sessions only.
 *
 * No streak, no day counter, no percentage ring, no badge: the plan §4B rules
 * are enforced here and in lib/workoutToday, and the tests pin them.
 */
export function TodayPanel({
  onStart,
}: {
  onStart: (door: TodayDoor) => void;
}): React.ReactElement {
  const today = localToday();
  const active = trpc.workouts.active.useQuery(undefined);
  const logs = trpc.workouts.logs.useQuery({ limit: 20 });
  const library = trpc.exercises.list.useQuery({});

  const view = active.data;
  const logList: WorkoutLogView[] = logs.data ?? [];
  const session = todaysSession(view, today);
  const first = session?.exercises[0];
  const last = trpc.workouts.lastExercise.useQuery(
    first?.exerciseId != null ? { exerciseId: first.exerciseId } : { name: first?.name ?? '' },
    { enabled: first !== undefined },
  );

  const lapse = lapseNotice(logList, today);
  const onRestDay = view?.plan != null && session === null;
  const doors = buildDoors({ session, last: last.data ?? null, onRestDay });
  const cells = weekCells(view, today);
  const rows = ifThenRows(view, today);
  const trend = bandTrend(logList);
  const line = planLine(view, today);
  const movements = library.data?.length ?? 0;

  const sets = session === null ? 0 : totalSets(session);

  return (
    <div className="stack">
      <div className="intro">
        <div>
          <p className="intro__eyebrow">Workouts · {longDateLabel(today)}</p>
          <h1>Today’s workout</h1>
          <p className="intro__sub">
            {line ??
              'No active block. Sets still record — they just have no target to compare against.'}
            {lapse !== null
              ? ' The block held still while you were away — no session expired.'
              : ''}
          </p>
        </div>
        {view?.plan != null && (
          <div className="intro__aside">
            <b className="num">
              {sets} sets{session !== null ? ` · ${session.exercises.length} exercises` : ''}
            </b>
            plan {view.plan.name ?? `Block ${view.plan.id}`}, set {view.plan.startDate}
            <br />
            every duration on this page is an estimate
          </div>
        )}
      </div>

      {lapse !== null && (
        <div className="notice mt-16">
          <span className="notice__mark" />
          <p>{lapse.label}</p>
        </div>
      )}

      <div className="grid grid--split mt-16">
        <div className="stack">
          <section className="panel panel--doors" aria-labelledby="doors-title">
            <div className="panel__head">
              <h2 className="panel__title" id="doors-title">
                {onRestDay ? 'Rest day' : 'Start here'}
              </h2>
              <p className="panel__note">
                {onRestDay ? 'nothing planned today' : 'smallest door first, every time'}
              </p>
            </div>
            <div className="doors">
              {doors.map((door) => (
                <button
                  key={door.n}
                  type="button"
                  className={door.primary ? 'door door--first' : 'door'}
                  onClick={() => onStart(door)}
                  aria-label={`${door.title}: ${door.note} About ${door.minutes} minutes.`}
                >
                  <span className="door__n">{door.n}</span>
                  <span>
                    <span className="door__title">{door.title}</span>
                    <span className="door__note">{door.note}</span>
                  </span>
                  <span className="door__go">
                    {door.cta}
                    <span className="door__time num">≈ {door.minutes} min</span>
                  </span>
                </button>
              ))}
            </div>
            <p className="panel__foot">
              <span>
                Every set saves as it is typed. Leaving after one set is a finished visit, not a
                failed session.
              </span>
            </p>
          </section>

          <section className="panel panel--week" aria-labelledby="week-title">
            <div className="panel__head">
              <h2 className="panel__title" id="week-title">
                The week
              </h2>
              <p className="panel__note">days are the plan, not a score</p>
            </div>
            <fieldset className="week hw-fieldset" aria-label="This week">
              {cells.map((cell) => (
                <div key={cell.date} className="week__day" data-kind={cell.state}>
                  <p className="week__d">{cell.dayLabel}</p>
                  <p className="week__n num">{cell.dayOfMonth}</p>
                  <p className="week__s">
                    {cell.state === 'rest' ? (
                      // one word for a rest day: the state label would repeat it
                      <span className="week__t">rest</span>
                    ) : (
                      <>
                        {cell.title}
                        {cell.durationLabel !== null ? (
                          <span className="week__t num">{cell.durationLabel}</span>
                        ) : null}
                        <span className="week__t">{WEEK_STATE_LABEL[cell.state]}</span>
                      </>
                    )}
                  </p>
                </div>
              ))}
            </fieldset>
            <p className="panel__foot">
              <span>
                A dash is a planned day with nothing recorded — it is a gap in the log, not a
                verdict.
              </span>
            </p>
          </section>

          <section className="panel panel--where" aria-labelledby="where-title">
            <div className="panel__head">
              <h2 className="panel__title" id="where-title">
                Where things are
              </h2>
              <p className="panel__note">no new top-level tabs</p>
            </div>
            <div className="dtable dtable--2">
              <div className="dtable__row">
                <span className="dtable__cell">
                  <a href="#history">
                    <strong>History</strong> — {logList.length} sessions
                  </a>
                </span>
                <span className="dtable__cell is-right">
                  <a className="btn btn--quiet btn--sm" href="#history">
                    open →
                  </a>
                </span>
              </div>
              <div className="dtable__row">
                <span className="dtable__cell">
                  <Link to="/workouts/equipment">
                    <strong>Equipment</strong> — bands, plates, ropes
                  </Link>
                </span>
                <span className="dtable__cell is-right">
                  <Link className="btn btn--quiet btn--sm" to="/workouts/equipment">
                    open →
                  </Link>
                </span>
              </div>
              <div className="dtable__row">
                <span className="dtable__cell">
                  <a href="#library">
                    <strong>How-to cards</strong> — {movements} movements
                  </a>
                </span>
                <span className="dtable__cell is-right">
                  <a className="btn btn--quiet btn--sm" href="#library">
                    open →
                  </a>
                </span>
              </div>
            </div>
          </section>
        </div>

        <div className="stack">
          <section className="panel panel--ifthen" aria-labelledby="ifthen-title">
            <div className="panel__head">
              <h2 className="panel__title" id="ifthen-title">
                Your if–then plan
              </h2>
              <p className="panel__note">stored as text, shown verbatim</p>
            </div>
            <div className="panel__body stack">
              {rows.length === 0 ? (
                <p className="hint">No planned rows this week — the block has no session here.</p>
              ) : (
                <div className="ifthen">
                  {rows.map((row) => (
                    <div
                      key={row.date}
                      className="ifthen__row"
                      data-today={row.isToday || undefined}
                    >
                      <span className="ifthen__text">
                        {row.condition} → <b>{row.title}</b>
                      </span>
                      {row.isToday && <span className="tag">today’s row</span>}
                    </div>
                  ))}
                </div>
              )}
              <p className="hint">
                Coach reads these rows back word for word. Editing a row changes the sentence, never
                the block. The week above is those rows, not a second plan.
              </p>
              {lapse !== null && (
                <div className="notice notice--accent">
                  <span className="notice__mark" />
                  <div className="stack">
                    <p>
                      <strong>Coming back after {lapse.days} days: is this still right?</strong>{' '}
                      This is the restart — it is asked once on the day you come back, not on every
                      visit.
                    </p>
                    <div className="row row--tight">
                      <button type="button" className="btn btn--sm">
                        Keep as written
                      </button>
                      <button type="button" className="btn btn--sm">
                        Change a row
                      </button>
                      <button type="button" className="btn btn--sm btn--quiet">
                        Ask Coach instead
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="panel panel--bandwork" aria-labelledby="bandwork-title">
            <div className="panel__head">
              <h2 className="panel__title" id="bandwork-title">
                Band work
              </h2>
              <p className="panel__note">
                last {Math.max(trend.points.length, 1)} sessions with band sets
              </p>
            </div>
            <div className="panel__body stack">
              {trend.points.length === 0 ? (
                <p className="hint">
                  No band sets recorded yet. A band set's work is estimated from the band's own
                  printed ratings and the range you record on the set.
                </p>
              ) : (
                <>
                  <div className="stats">
                    <div className="stat">
                      <span className="stat__v num">
                        {formatNumber(trend.totalJ, 0)} <small>J</small>
                      </span>
                      <span className="stat__l">total work, estimated</span>
                    </div>
                    <div className="stat">
                      <span className="stat__v num">
                        {trend.meanForceN === null ? '—' : lbfLabel(trend.meanForceN)}{' '}
                      </span>
                      <span className="stat__l">mean force, estimated</span>
                    </div>
                  </div>
                  <BandBars points={trend.points} />
                  <p className="legend">
                    <span>
                      <i />
                      J, estimated
                    </span>
                    <span>band sets only — never added to lb</span>
                  </p>
                  {trend.commonSetup !== null && (
                    <p className="hint">
                      Common setup: <span className="num">{trend.commonSetup}</span>. Nothing here
                      is a personal best; the same setup is what makes two sessions comparable.
                    </p>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/** A CSS bar plot — one column per session, joules only, no axis mixing. */
function BandBars({ points }: { points: { date: string; joules: number }[] }): React.ReactElement {
  const max = Math.max(...points.map((point) => point.joules), 1);
  return (
    <div className="plot" style={{ ['--plot-cols' as string]: points.length }}>
      <div className="plot__y" aria-hidden="true">
        <span>{formatNumber(max, 0)}</span>
        <span>{formatNumber(max * 0.66, 0)}</span>
        <span>{formatNumber(max * 0.33, 0)}</span>
        <span>0</span>
      </div>
      <div
        className="plot__area"
        role="img"
        aria-label={`Estimated band work in joules for the last ${points.length} sessions with band sets: ${points
          .map((point) => `${point.joules} joules on ${point.date}`)
          .join(', ')}.`}
      >
        <span className="plot__gridline" style={{ top: 0 }} />
        <span className="plot__gridline" style={{ top: '33.33%' }} />
        <span className="plot__gridline" style={{ top: '66.66%' }} />
        <div className="plot__bars">
          {points.map((point) => (
            <span key={point.date} className="plot__col">
              <i className="plot__bar" style={{ height: `${(point.joules / max) * 100}%` }} />
            </span>
          ))}
        </div>
      </div>
      <div />
      <div className="plot__x" aria-hidden="true">
        {points.map((point) => (
          <span key={point.date}>{point.date.slice(5).replace('-', '/')}</span>
        ))}
      </div>
    </div>
  );
}
