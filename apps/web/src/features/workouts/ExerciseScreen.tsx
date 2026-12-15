// /workouts/exercise/$exerciseId — _how do I do this?_
// (`docs/plans/workouts-rebuild.md` §5 Exercise, §6 states, §9.3 units).
//
// Content order is the plan's, in that order: the authored steps, the cues, the
// safety line, the last five performances, **one** chart mode at a time, then the
// demo. The screen adds no prose of its own: the steps and cues are the library's
// copy, the numbers are the read's, and the only sentences here are the copy
// register's short ones (a gap the library never filled, an empty history).
//
// The two chart modes are load kinds, not display options: a mass e1RM in pounds
// and modelled band work in joules cannot share an axis, so exactly one series is
// rendered and the caption carries that series' unit. `aria-pressed` names the
// one that is showing.

import { useState } from 'react';

import { Icon } from '../../components/workouts/Icon';
import { trpc } from '../../lib/trpc';
import { copy } from './copy';
import {
  CHART_MODES,
  type ChartMode,
  chartCaptionFor,
  chartPoints,
  chartPolyline,
  guideView,
  neverPerformed,
  performanceRows,
  stepRows,
} from './exercise';
import { ErrorRow, PageHead, SectionHeading, SkeletonRows, staleLine } from './states';

/** The movement's own page. `exerciseId` decides which row the reads use. */
export function ExerciseScreen({
  exerciseId,
}: {
  readonly exerciseId: number;
}): React.ReactElement {
  const detail = trpc.exercises.get.useQuery({ exerciseId });
  const performances = trpc.workoutSessions.recentPerformances.useQuery({ exerciseId });
  const history = trpc.workoutSessions.exerciseHistory.useQuery({ exerciseId });
  const [mode, setMode] = useState<ChartMode>('mass');

  const failed = detail.isError && detail.data === undefined;
  const guide = guideView(detail.data);
  const rows = performanceRows(performances.data);
  const points = chartPoints(history.data, mode);
  const caption = chartCaptionFor(points);
  const stale =
    staleLine(performances.isError, performances.dataUpdatedAt) ??
    staleLine(history.isError, history.dataUpdatedAt);

  if (failed) {
    return (
      <div>
        <PageHead title={copy.exerciseHeading} />
        <ErrorRow
          text={copy.exerciseError}
          onRetry={() => {
            void detail.refetch();
          }}
        />
      </div>
    );
  }

  if (detail.isPending || detail.data === undefined) return <SkeletonRows count={5} />;

  const facts = [...detail.data.families, ...detail.data.equipment].join(' · ');

  return (
    <div>
      <PageHead title={detail.data.name} aside={stale ?? (facts === '' ? undefined : facts)} />

      {guide === null ? null : (
        <>
          <section aria-labelledby="steps-heading">
            <SectionHeading id="steps-heading">{copy.exerciseStepsHeading}</SectionHeading>
            {guide.steps.length === 0 ? (
              <p className="tl-statement">{guide.stepsGap ?? copy.exerciseGapSteps}</p>
            ) : (
              <ol className="tl-steps">
                {stepRows(guide.steps).map((step) => (
                  <li key={step.key} className="tl-step-item">
                    <span className="tl-index">{step.position + 1}</span>
                    <span className="tl-label">{step.text}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section aria-labelledby="cues-heading">
            <SectionHeading id="cues-heading">{copy.exerciseCuesHeading}</SectionHeading>
            {guide.cues.length === 0 ? (
              <p className="tl-statement">{guide.cuesGap ?? copy.exerciseGapCues}</p>
            ) : (
              <ul className="tl-list">
                {stepRows(guide.cues).map((cue) => (
                  <li key={cue.key} className="tl-cue">
                    <Icon name="check" />
                    <span className="tl-label">{cue.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {guide.safety === null ? null : (
            <p className="tl-safety">
              <Icon name="alert" />
              <span className="tl-label">{guide.safety}</span>
            </p>
          )}
        </>
      )}

      <section aria-labelledby="last-heading">
        <SectionHeading id="last-heading">{copy.exerciseLastHeading}</SectionHeading>
        {performances.isPending ? (
          <SkeletonRows count={5} />
        ) : neverPerformed(performances.data) || rows.length === 0 ? (
          <p className="tl-statement">{copy.exerciseEmpty}</p>
        ) : (
          <ul className="tl-list">
            {rows.map((row) => (
              <li key={row.key} className="tl-row">
                <Icon name="exercise" />
                <span className="tl-label">{row.label}</span>
                <span className="tl-meta">{row.load}</span>
                <span className="tl-value">{row.estimate}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="chart-heading">
        <SectionHeading id="chart-heading">{copy.exerciseChartHeading}</SectionHeading>
        <fieldset className="tl-chips" aria-label={copy.exerciseChartHeading}>
          {CHART_MODES.map((option) => (
            <button
              key={option.id}
              type="button"
              className="tl-chip"
              aria-pressed={mode === option.id}
              onClick={() => {
                setMode(option.id);
              }}
            >
              {option.label}
            </button>
          ))}
        </fieldset>
        {history.isPending ? (
          <SkeletonRows count={1} />
        ) : points.length === 0 ? (
          <p className="tl-statement">{copy.exerciseChartNone}</p>
        ) : (
          <>
            <svg
              className="tl-chart"
              viewBox="0 0 100 40"
              preserveAspectRatio="none"
              role="img"
              aria-label={caption}
              data-chart-mode={mode}
            >
              {points.length === 1 ? (
                <circle cx={50} cy={20} r={2} fill="currentColor" />
              ) : (
                <polyline
                  points={chartPolyline(points)}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
            <p className="tl-t13" data-testid="chart-caption">
              {caption}
            </p>
          </>
        )}
      </section>

      <section aria-labelledby="demo-heading">
        <SectionHeading id="demo-heading">{copy.exerciseDemoHeading}</SectionHeading>
        {guide === null || guide.demoUrl === null ? (
          <p className="tl-statement">{guide?.demoGap ?? copy.exerciseGapDemo}</p>
        ) : (
          <a className="tl-row" href={guide.demoUrl} target="_blank" rel="noreferrer">
            <Icon name="session" />
            <span className="tl-label">{copy.exerciseWatchOnWeb}</span>
            <span className="tl-meta">{detail.data.name}</span>
            <Icon name="chevron" className="tl-chevron" />
          </a>
        )}
      </section>
    </div>
  );
}
