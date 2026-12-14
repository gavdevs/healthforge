import { formatNumber } from '@healthforge/shared/utils';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { localToday } from '../../lib/dates';
import { trpc } from '../../lib/trpc';
import {
  bandJoules,
  durationLabel,
  effortRows,
  filterLogs,
  historyTotals,
  labelLookup,
  meanForceLabel,
  receiptRows,
  sessionSets,
  sessionTypeChips,
  weeklyCounts,
} from '../../lib/workoutHistory';
import { longDateLabel, shortDateLabel } from '../../lib/workoutToday';
import { DTable } from './DTable';

/** The measured columns this build cannot read yet — labelled, never zero-filled. */
const UNAVAILABLE_COLUMNS = ['HR', 'Strain'] as const;

/**
 * The History region of /workouts (#history): sessions newest first, each one
 * opening to the sets that were saved, the effort comparison with its columns
 * kept apart, and counts per completed week.
 *
 * It carries no personal-record board, no deletion, no combined effort score,
 * no "days since" counter and no comparison with anyone else — plan §4B rule 6.
 */
export function HistoryRegion(): React.ReactElement {
  const today = localToday();
  const logsQuery = trpc.workouts.logs.useQuery({ limit: 50 });
  const equipmentQuery = trpc.equipment.list.useQuery();
  const [filter, setFilter] = useState<string | null>(null);
  const regionRef = useRef<HTMLElement>(null);

  const logs = logsQuery.data ?? [];
  const label = labelLookup(equipmentQuery.data ?? []);
  const chips = sessionTypeChips(logs);
  const visible = filterLogs(logs, filter);
  const totals = historyTotals(logs);
  const weeks = weeklyCounts(logs, today);
  const efforts = effortRows(visible, 6);
  const newest = logs[0];

  // The browser resolves an incoming #history before the logs have arrived, so
  // the jump lands short. Re-run it once the rows are on the page.
  useEffect(() => {
    if (logs.length === 0) return;
    if (window.location.hash !== '#history') return;
    regionRef.current?.scrollIntoView({ block: 'start' });
  }, [logs.length]);

  return (
    <section className="stack" id="history" aria-labelledby="history-title" ref={regionRef}>
      <div className="intro">
        <div>
          <p className="intro__eyebrow">Workouts · history</p>
          <h1 id="history-title">History</h1>
          <p className="intro__sub">
            {logs.length === 0
              ? 'Nothing logged yet. The first session can be one set.'
              : `${logs.length} session${logs.length === 1 ? '' : 's'}. A row opens to the sets that were saved — reps, RIR and estimated work per exercise.`}
          </p>
        </div>
        <div className="intro__aside">
          <b className="num">
            {logs.length} {logs.length === 1 ? 'session' : 'sessions'}
          </b>
          {newest !== undefined
            ? `latest ${shortDateLabel(newest.date)}`
            : 'nothing summarised away'}
          <br />
          nothing is summarised away
        </div>
      </div>

      {logs.length === 0 ? (
        <section className="panel mt-16" aria-labelledby="empty-title">
          <div className="panel__head">
            <h2 className="panel__title" id="empty-title">
              No sessions yet
            </h2>
            <p className="panel__note">nothing to summarise</p>
          </div>
          <div className="panel__body stack">
            <p>
              There is no history until something is logged. The first session can be one set — it
              records with no plan attached and appears here as a real row, not a placeholder.
            </p>
            <div className="row row--tight">
              <a className="btn btn--primary" href="#session">
                Start with one set
              </a>
              <a className="btn" href="#today">
                Back to Today
              </a>
            </div>
            <p className="hint">
              The empty state is not a prompt to train harder. It is a page with nothing on it yet.
            </p>
          </div>
        </section>
      ) : (
        <>
          <div className="row row--between mt-16" style={{ alignItems: 'baseline' }}>
            <fieldset className="row row--tight hw-fieldset" aria-label="Filter sessions">
              {chips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  className={filter === chip.title ? 'chip chip--on' : 'chip'}
                  aria-pressed={filter === chip.title}
                  onClick={() => setFilter(chip.title)}
                >
                  {chip.label}
                </button>
              ))}
            </fieldset>
            <p className="hint" style={{ margin: 0 }}>
              Newest first · partial sessions are marked, never hidden
            </p>
          </div>

          <div className="grid grid--split">
            <div className="stack">
              <section className="panel" aria-labelledby="sessions-title">
                <div className="panel__head">
                  <h2 className="panel__title" id="sessions-title">
                    Sessions
                  </h2>
                  <p className="panel__note">open a row for its receipt</p>
                </div>
                {visible.map((log, index) => {
                  const rows = receiptRows(log, label);
                  const joules = bandJoules(log);
                  const means = meanForceLabel(log);
                  const duration = durationLabel(log);
                  return (
                    <details key={log.id} className="hist" open={index === 0}>
                      <summary>
                        <span className="hist__date num">{shortDateLabel(log.date)}</span>
                        <span>
                          <span className="hist__title">{log.sessionTitle}</span>
                          <span className="hist__meta">
                            {log.exercises.length}{' '}
                            {log.exercises.length === 1 ? 'exercise' : 'exercises'}
                            {' · '}
                            {sessionSets(log)} {sessionSets(log) === 1 ? 'set' : 'sets'}
                            {joules > 0 ? ` · ${formatNumber(joules, 0)} J band work, est.` : ''}
                          </span>
                        </span>
                        <span className="hist__dur num">{duration ?? ''}</span>
                        <span className="tag">recorded</span>
                      </summary>
                      <div className="hist__body stack">
                        <DTable
                          label={`Sets recorded on ${shortDateLabel(log.date)}`}
                          variant="sessions"
                          head={['Exercise', 'Setup', 'Reps', 'RIR', 'Work, est.']}
                          right={[2, 3, 4]}
                          rows={rows.map((row) => ({
                            key: row.exercise,
                            cells: [
                              row.exerciseId === null ? (
                                row.exercise
                              ) : (
                                <Link
                                  key="exercise"
                                  to="/workouts/exercise/$exerciseId"
                                  params={{ exerciseId: String(row.exerciseId) }}
                                >
                                  {row.exercise}
                                </Link>
                              ),
                              row.setup,
                              row.reps,
                              row.rir,
                              row.workKind === 'joules' ? (
                                <span key="work" className="num">
                                  {row.work}
                                </span>
                              ) : (
                                row.work
                              ),
                            ],
                          }))}
                        />

                        <p className="hint" style={{ padding: '0 16px' }}>
                          {joules > 0
                            ? `Band work shown: ${formatNumber(joules, 0)} J estimated${means !== null ? `, mean ${means}` : ''}.`
                            : 'No band sets in this session.'}{' '}
                          A set whose setup was recorded but whose force basis is missing says so —
                          it is never filled with a zero.
                        </p>

                        <div className="panel" style={{ borderWidth: '1px 0 0' }}>
                          <div className="panel__head">
                            <h3 className="panel__title">Effort — three numbers, kept apart</h3>
                            <p className="panel__note">no combined score</p>
                          </div>
                          <DTable
                            label="Effort comparison"
                            variant="effort"
                            head={[
                              'Session',
                              'Felt · your call (0–10)',
                              'Strength · estimate (0–100)',
                              'HR · Health Connect (0–100)',
                              'Strain · Whoop/Edge (0–21)',
                              'Δ · felt − strength/10',
                            ]}
                            right={[1, 2, 3, 4, 5]}
                            rows={efforts.map((row) => ({
                              key: String(row.logId),
                              cells: [
                                shortDateLabel(row.date),
                                row.felt === null ? '—' : formatNumber(row.felt, 1),
                                row.strength === null ? '—' : formatNumber(row.strength, 0),
                                row.heartRate === null ? '—' : formatNumber(row.heartRate, 0),
                                row.strain === null ? '—' : formatNumber(row.strain, 1),
                                row.delta === null ? '—' : formatNumber(row.delta, 1),
                              ],
                            }))}
                          />
                          <div className="panel__body stack">
                            <p className="hint">
                              A dash means the input does not exist — no phone session was matched,
                              or the wearable has not exported that day. It is never filled with a
                              zero, and missing heart rate never becomes “recovery”. The measured
                              columns (strength, HR, strain) land when the health archive read
                              ships; felt is your own RPE and is on this page today.
                            </p>
                            <p className="hint">
                              Δ is calibration, not a grade: it puts the strength estimate on the
                              same 0–10 scale as your felt number and subtracts it. HR and strain
                              never enter Δ{` (${UNAVAILABLE_COLUMNS.join('/')} unread here)`}.
                            </p>
                          </div>
                        </div>

                        {log.notes !== null && (
                          <p className="hint" style={{ padding: '0 16px 12px' }}>
                            Note on this session: <em>“{log.notes}”</em>
                          </p>
                        )}
                      </div>
                    </details>
                  );
                })}
                {visible.length === 0 && (
                  <p className="panel__foot">
                    <span>No sessions with that title yet.</span>
                  </p>
                )}
                <p className="panel__foot">
                  <span>Nothing is deleted or archived out of reach.</span>
                  <span>
                    {visible.length} of {logs.length} shown
                  </span>
                </p>
              </section>
            </div>

            <div className="stack">
              <section className="panel" aria-labelledby="hist-totals-title">
                <div className="panel__head">
                  <h2 className="panel__title" id="hist-totals-title">
                    Counts
                  </h2>
                  <p className="panel__note">counts, not scores</p>
                </div>
                <div className="panel__body stack">
                  <div className="stats stats--4">
                    <div className="stat">
                      <span className="stat__v num">{totals.sessions}</span>
                      <span className="stat__l">sessions</span>
                    </div>
                    <div className="stat">
                      <span className="stat__v num">{totals.bandOnly}</span>
                      <span className="stat__l">band-only sessions</span>
                    </div>
                    <div className="stat">
                      <span className="stat__v num">{totals.partial}</span>
                      <span className="stat__l">partial sessions</span>
                    </div>
                    <div className="stat">
                      <span className="stat__v num">{totals.withEffort}</span>
                      <span className="stat__l">sessions with a felt number</span>
                    </div>
                  </div>
                  {weeks.length > 0 && (
                    <>
                      <div className="plot">
                        <div className="plot__y" aria-hidden="true">
                          <span>{Math.max(...weeks.map((week) => week.sessions))}</span>
                          <span>0</span>
                        </div>
                        <div
                          className="plot__area"
                          role="img"
                          aria-label={`Sessions per completed week: ${weeks
                            .map((week) => `${week.sessions} in the week of ${week.label}`)
                            .join(', ')}.`}
                        >
                          <span className="plot__gridline" style={{ top: 0 }} />
                          <span className="plot__gridline" style={{ top: '50%' }} />
                          <div className="plot__bars">
                            {weeks.map((week) => (
                              <span key={week.weekStart} className="plot__col">
                                <i
                                  className="plot__bar"
                                  style={{
                                    height: `${(week.sessions / Math.max(...weeks.map((w) => w.sessions), 1)) * 100}%`,
                                  }}
                                />
                              </span>
                            ))}
                          </div>
                        </div>
                        <div />
                        <div className="plot__x" aria-hidden="true">
                          {weeks.map((week) => (
                            <span key={week.weekStart}>{week.label}</span>
                          ))}
                        </div>
                      </div>
                      <p className="hint">
                        Sessions per completed week, counted by date. This week is not counted until
                        it ends — a week in progress is not a shortfall. No targets, no
                        consecutive-day counter, no comparison with anyone.
                      </p>
                    </>
                  )}
                  {newest !== undefined && (
                    <p className="hint">Latest session: {longDateLabel(newest.date)}.</p>
                  )}
                </div>
              </section>

              <section className="panel panel--quiet" aria-labelledby="hist-absent-title">
                <div className="panel__head">
                  <h2 className="panel__title" id="hist-absent-title">
                    Deliberately absent
                  </h2>
                  <p className="panel__note">adherence rules</p>
                </div>
                <div className="panel__body">
                  <ul className="cues">
                    <li>No consecutive-day counter, no “days since last”, no chain graphic.</li>
                    <li>No personal records board — different setups are different loads.</li>
                    <li>No deletion on this page: a wrong set is corrected, not erased.</li>
                  </ul>
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
