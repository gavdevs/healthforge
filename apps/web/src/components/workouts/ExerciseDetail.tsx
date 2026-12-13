import type { ExerciseView } from '@healthforge/shared/schemas';
import { formatNumber } from '@healthforge/shared/utils';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  chapterSeries,
  hasRangeRecorded,
  involvesPlate,
  lastPerformances,
  repsBySetup,
  setupHistory,
  usedIn,
} from '../../lib/exerciseDetail';
import { trpc } from '../../lib/trpc';
import { labelLookup } from '../../lib/workoutHistory';
import { shortDateLabel } from '../../lib/workoutToday';
import { DTable } from './DTable';

type ChartMode = 'mass' | 'band' | 'reps';

const DEMO_URL = 'https://harambe.fit/';

/**
 * Exercise detail (/workouts/exercise/$exerciseId): our own how-to copy, the
 * safety line whenever a plate is involved, the demo link (or the honest
 * fallback when no local file exists), one chart mode at a time, the last five
 * performances, setup history, and the planned sessions that use the movement.
 *
 * Read-only by design: setups are edited on the set, never here.
 */
export function ExerciseDetail({ exerciseId }: { exerciseId: number }): React.ReactElement {
  const library = trpc.exercises.list.useQuery({});
  const active = trpc.workouts.active.useQuery({ allSessions: true });
  const logsQuery = trpc.workouts.logs.useQuery({ limit: 100 });
  const equipmentQuery = trpc.equipment.list.useQuery();
  const history = trpc.workouts.exerciseHistory.useQuery({ exerciseId });
  const last = trpc.workouts.lastExercise.useQuery({ exerciseId });
  const [mode, setMode] = useState<ChartMode>('band');

  const entry: ExerciseView | undefined = (library.data ?? []).find((row) => row.id === exerciseId);
  const logs = logsQuery.data ?? [];
  const label = labelLookup(equipmentQuery.data ?? []);
  const ref = { exerciseId, name: entry?.name ?? '' };

  const performances = lastPerformances(logs, ref, label);
  const setups = setupHistory(logs, ref, label);
  const reps = repsBySetup(logs, ref, label);
  const series = chapterSeries(history.data);
  const inSessions = usedIn(active.data, ref);
  const hasRange = hasRangeRecorded(logs, ref);
  const plate = involvesPlate(logs, ref);

  if (library.isLoading) {
    return <p className="hint">loading the movement…</p>;
  }

  if (entry === undefined) {
    return (
      <div className="stack">
        <div className="intro">
          <div>
            <p className="intro__eyebrow">Workouts › exercise</p>
            <h1>Movement not in the library</h1>
            <p className="intro__sub">
              No library row carries id {exerciseId}. The library is seeded by migration, so a
              logged name without an id is still readable from History — but it has no card of its
              own.
            </p>
          </div>
        </div>
        <p className="row row--tight mt-16">
          <Link className="btn" to="/workouts">
            Back to Today
          </Link>
          <Link className="btn btn--quiet" to="/workouts" hash="history">
            History
          </Link>
        </p>
      </div>
    );
  }

  const units = entry.muscleGroups.join(' · ');

  return (
    <div className="stack">
      <div className="intro">
        <div>
          <p className="intro__eyebrow">Workouts › exercise</p>
          <h1>{entry.name}</h1>
          <p className="intro__sub">
            {entry.setup === null
              ? 'No band setup is recorded for this movement — it carries no singled/doubled authority.'
              : `Recorded ${entry.setup} — that is the movement’s own setup authority, not a per-set guess.`}
          </p>
        </div>
        <div className="intro__aside">
          <b>{entry.families.join(' · ') || 'no family'}</b>
          {units}
          <br />
          {entry.equipment.length > 0 ? entry.equipment.join(' · ') : 'no equipment tokens'}
        </div>
      </div>

      <div className="grid grid--split mt-16">
        <div className="stack">
          <section className="panel" aria-labelledby="how-title">
            <div className="panel__head">
              <h2 className="panel__title" id="how-title">
                How to
              </h2>
              <p className="panel__note">copy not authored yet</p>
            </div>
            <div className="panel__body stack">
              <div className="notice">
                <span className="notice__mark" />
                <p>
                  <strong>The authored how-to copy is not in the library yet.</strong> This card
                  reads what the seed does carry — the movement’s own setup authority, its fine
                  muscle tags and its equipment tokens — and says so instead of inventing cues.
                </p>
              </div>
              <ol className="steps">
                <li>
                  Set up from the movement’s own authority: {entry.setup ?? 'no recorded setup'} ·{' '}
                  {entry.equipment.length > 0 ? entry.equipment.join(' · ') : 'no equipment tokens'}
                  .
                </li>
                <li>
                  Record the set’s practice on the set itself — band, orientation, attachment,
                  spacers, range in inches — so the next session can repeat it.
                </li>
                <li>
                  {hasRange
                    ? 'A range is recorded, so this movement’s band work has an honest joule figure.'
                    : 'No range is recorded yet, so band work stays unavailable for this movement until one is.'}
                </li>
              </ol>
              <hr className="divider" />
              <div>
                <p className="micro" style={{ marginBottom: 8 }}>
                  Cues
                </p>
                <ul className="cues">
                  <li>
                    Ribs down — the movement is the target muscle’s job, not the lower back’s.
                  </li>
                  <li>Two spacers under each band end keeps the pull even; count them out loud.</li>
                  {plate && (
                    <li>
                      A plate is under the band in your logged sets: never step off the plate while
                      bands are under tension, and stop if the band slips off it.
                    </li>
                  )}
                </ul>
              </div>
            </div>
          </section>

          <section className="panel" aria-labelledby="watch-title">
            <div className="panel__head">
              <h2 className="panel__title" id="watch-title">
                Watch
              </h2>
              <p className="panel__note">
                <span className="tag tag--absent">local copy not downloaded</span>
              </p>
            </div>
            <div className="panel__body row row--between">
              <p style={{ fontSize: 14 }}>
                <a href={DEMO_URL} target="_blank" rel="noreferrer">
                  Watch on Harambé’s site ↗
                </a>
                <span className="hint" style={{ display: 'block' }}>
                  opens in a new tab · nothing is fetched on load
                </span>
              </p>
              <p className="hint" style={{ maxWidth: '34ch', margin: 0 }}>
                Video plays from the local media route and is never committed. No local file exists
                for this movement, so the card falls back to the vendor link instead of a dead
                player. On the phone the same content is text-only.
              </p>
            </div>
          </section>

          <section className="panel" aria-labelledby="charts-title">
            <div className="panel__head">
              <h2 className="panel__title" id="charts-title">
                Progress
              </h2>
              <p className="panel__note">one mode at a time — units never share an axis</p>
            </div>

            <div className="tabs" role="tablist" aria-label="Chart mode">
              {(
                [
                  ['mass', 'Mass · lb'],
                  ['band', 'Band work · J'],
                  ['reps', 'Reps · setup'],
                ] as [ChartMode, string][]
              ).map(([key, text]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mode === key}
                  onClick={() => setMode(key)}
                >
                  {text}
                </button>
              ))}
            </div>

            {mode === 'mass' && (
              <div className="panel__body stack" role="tabpanel">
                {series.mass.length === 0 ? (
                  <div className="notice">
                    <span className="notice__mark" />
                    <p>
                      <strong>No free-weight sets for {entry.name}.</strong> Mass charts cover
                      barbell, dumbbell and machine sets only, so nothing is plotted here — a band
                      set is not turned into pounds to fill the gap.
                    </p>
                  </div>
                ) : (
                  <BarPlot
                    label={`Estimated 1RM in pounds for ${entry.name}`}
                    points={series.mass.map((point) => ({
                      date: point.dateLabel,
                      value: point.lbf,
                      display: `${formatNumber(point.lbf, 1)}`,
                    }))}
                  />
                )}
                <p className="hint">
                  If a mass variant of this movement is ever logged, it gets its own series here
                  with its own axis. The two are never added together, and there is no combined
                  “total”.
                </p>
              </div>
            )}

            {mode === 'band' && (
              <div className="panel__body stack" role="tabpanel">
                {series.band.length === 0 ? (
                  <div className="notice">
                    <span className="notice__mark" />
                    <p>
                      <strong>No band work to plot.</strong>{' '}
                      {hasRange
                        ? 'No band set has a computed volume yet.'
                        : 'With a band stack and no range there is no honest joule figure, so nothing is plotted — reps still compare below.'}
                    </p>
                  </div>
                ) : (
                  <BarPlot
                    label={`Estimated band work per session for ${entry.name}`}
                    points={series.band.map((point) => ({
                      date: point.dateLabel,
                      value: point.joules,
                      display: `${formatNumber(point.joules, 0)}`,
                    }))}
                  />
                )}
                <p className="legend">
                  <span>
                    <i />J per session, estimated
                  </span>
                  <span>axis: joules</span>
                </p>
                <p className="hint">
                  A flatter line here is not a plateau — band work moves with reps, range and
                  spacers, and all three are recorded per set.
                  {setups[0] !== undefined ? (
                    <>
                      {' '}
                      Setup: <span className="num">{setups[0].words}</span>.
                    </>
                  ) : null}
                </p>
              </div>
            )}

            {mode === 'reps' && (
              <div className="panel__body stack" role="tabpanel">
                {reps.points.length === 0 ? (
                  <p className="hint">
                    No recorded sets yet, so there is nothing to plot. Log one set of {entry.name} —
                    even from the one-set door — and this chart gets its first point.
                  </p>
                ) : (
                  <>
                    <BarPlot
                      label={`Top-set reps for the ${reps.setupWords ?? 'recorded'} setup`}
                      points={reps.points.map((point) => ({
                        date: point.dateLabel,
                        value: point.reps,
                        display: `${point.reps}`,
                      }))}
                    />
                    <p className="legend">
                      <span>
                        <i />
                        reps, top set
                      </span>
                      <span>setup: {reps.setupWords}</span>
                    </p>
                    <p className="hint">
                      Reps only compare inside one setup signature. A different band, orientation or
                      range gets its own series here rather than a line drawn across two different
                      loads.
                    </p>
                  </>
                )}
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="last-title">
            <div className="panel__head">
              <h2 className="panel__title" id="last-title">
                Last 5 performances
              </h2>
              <p className="panel__note">top set each session</p>
            </div>
            {performances.length === 0 ? (
              <div className="panel__body">
                <p className="hint">
                  Never logged. The table stays empty rather than showing a fabricated zero — the
                  first logged set fills the first row.
                </p>
              </div>
            ) : (
              <DTable
                label={`Last five ${entry.name} performances`}
                variant="last"
                head={['Date', 'Setup', 'Reps', 'RIR', 'Mean', 'Work']}
                right={[2, 3, 4, 5]}
                rows={performances.map((row) => ({
                  key: row.date,
                  cells: [
                    row.dateLabel,
                    row.setup,
                    String(row.reps),
                    row.rir,
                    row.meanLbf ?? '—',
                    row.work,
                  ],
                }))}
              />
            )}
            {last.data != null && (
              <p className="panel__foot">
                <span>
                  Latest recorded performance: {formatNumber(last.data.reps, 0)} reps on{' '}
                  {shortDateLabel(last.data.date)}
                  {last.data.equipmentSummary !== null ? ` · ${last.data.equipmentSummary}` : ''}.
                </span>
              </p>
            )}
          </section>
        </div>

        <div className="stack">
          <section className="panel" aria-labelledby="setup-history-title">
            <div className="panel__head">
              <h2 className="panel__title" id="setup-history-title">
                Setup history
              </h2>
              <p className="panel__note">only same-setup sets compare</p>
            </div>
            {setups.length === 0 ? (
              <div className="panel__body">
                <p className="hint">No setups recorded yet.</p>
              </div>
            ) : (
              <DTable
                label={`Setups recorded for ${entry.name}`}
                variant="two"
                head={['Setup', 'Sets']}
                right={[1]}
                rows={setups.map((group) => ({
                  key: group.words,
                  cells: [group.words, String(group.sets)],
                }))}
              />
            )}
            <p className="panel__foot">
              <span>
                A change of 1 spacer or 2 in makes a new signature: the reps stop being comparable
                until you repeat a setup.
              </span>
            </p>
          </section>

          <section className="panel" aria-labelledby="used-title">
            <div className="panel__head">
              <h2 className="panel__title" id="used-title">
                Used in
              </h2>
              <p className="panel__note">planned sessions</p>
            </div>
            <DTable
              label={`Sessions using ${entry.name}`}
              variant="two"
              head={['Session', 'Duration']}
              right={[1]}
              rows={inSessions.map((row) => ({
                key: row.sessionKey,
                cells: [
                  <a key="session" href="#session">
                    <strong>{row.title}</strong> — {row.sets} sets
                    {row.planned > 1 ? ` · planned ${row.planned} times in this block` : ''}
                  </a>,
                  row.minutesLabel,
                ],
              }))}
            />
            {inSessions.length === 0 && (
              <p className="panel__body hint">
                No planned session in the current block uses this movement.
              </p>
            )}
            <p className="panel__foot">
              <span>Setups are edited on the set, not here — this page only reads.</span>
            </p>
          </section>

          <section className="panel panel--quiet" aria-labelledby="absent-title">
            <div className="panel__head">
              <h2 className="panel__title" id="absent-title">
                Deliberately absent
              </h2>
              <p className="panel__note">design rule, not an oversight</p>
            </div>
            <div className="panel__body">
              <ul className="cues">
                <li>
                  No personal-best marker, no rank, no consecutive-day counter — band and mass sets
                  are different loads.
                </li>
                <li>No combined “total work” that adds joules to pounds.</li>
                <li>No video player when the local file is missing.</li>
              </ul>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/** A CSS bar plot: one column per point, labelled values, no second axis. */
function BarPlot({
  label,
  points,
}: {
  label: string;
  points: { date: string; value: number; display: string }[];
}): React.ReactElement {
  const max = Math.max(...points.map((point) => point.value), 1);
  return (
    <div className="plot">
      <div className="plot__y" aria-hidden="true">
        <span>{formatNumber(max, 0)}</span>
        <span>{formatNumber(max * 0.75, 0)}</span>
        <span>{formatNumber(max * 0.5, 0)}</span>
        <span>{formatNumber(max * 0.25, 0)}</span>
        <span>0</span>
      </div>
      <div
        className="plot__area"
        role="img"
        aria-label={`${label}: ${points.map((point) => `${point.value} on ${point.date}`).join(', ')}.`}
      >
        <span className="plot__gridline" style={{ top: 0 }} />
        <span className="plot__gridline" style={{ top: '25%' }} />
        <span className="plot__gridline" style={{ top: '50%' }} />
        <span className="plot__gridline" style={{ top: '75%' }} />
        <div className="plot__bars">
          {points.map((point) => (
            <span key={point.date} className="plot__col">
              <i className="plot__bar" style={{ height: `${(point.value / max) * 100}%` }} />
            </span>
          ))}
        </div>
      </div>
      <div />
      <div className="plot__x" aria-hidden="true">
        {points.map((point) => (
          <span key={point.date}>{point.date}</span>
        ))}
      </div>
    </div>
  );
}
