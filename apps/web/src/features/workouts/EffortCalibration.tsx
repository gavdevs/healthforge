// The calibration block of `/workouts/history` (rebuild §5 History, W8) — felt
// beside measured, a signed Δ, and the 28-day line.
//
// §11 is the reason this is a table and not a score: "felt and measured stay
// separate columns with a calibration Δ". So there is no combined number here,
// no threshold, no colour, and no word that grades the owner. The three missing
// cases of the spec each land on their own cell as an em dash:
//
// - no felt rating (the close question was skipped) → felt `—`, Δ `—`;
// - no performed rep (nothing to estimate) → strength `—`, Δ `—`;
// - no linked health session, or no usable HR basis → HR `—`;
// - nothing exported from the device → strain `—`.
//
// The block also carries its own five states (§6): skeleton rows at the final
// height while the read is in flight, one statement when nothing is finished in
// the window, a row that names the retry on failure, the rows still readable
// when a later read fails, and — because the Δ line is drawn from the same
// rows — the line's withheld state says how many sessions are matched so far.

import { trpc } from '../../lib/trpc';
import { copy } from './copy';
import {
  DELTA_VIEWBOX,
  deltaCaption,
  deltaLineReady,
  deltaPoints,
  deltaPolyline,
  deltaZeroY,
  EFFORT_COLUMNS,
  EFFORT_WINDOW,
  effortRows,
} from './effort';
import { ErrorRow, SectionHeading, SkeletonRows } from './states';

/** The block: heading, table, notes, line. Renders nothing above the heading. */
export function EffortCalibration(): React.ReactElement {
  const effort = trpc.workoutSessions.effort.useQuery({ days: EFFORT_WINDOW });
  const rows = effortRows(effort.data);
  const points = deltaPoints(effort.data);
  const caption = deltaCaption(points);
  const failed = effort.isError && effort.data === undefined;

  return (
    <section aria-labelledby="calibration-heading">
      <SectionHeading id="calibration-heading">{copy.historyEffortHeading}</SectionHeading>

      {failed ? (
        <ErrorRow
          text={copy.effortError}
          onRetry={() => {
            void effort.refetch();
          }}
        />
      ) : effort.isPending ? (
        // skeleton rows at the final height: the block does not change shape
        // when the read lands, and there is no spinner anywhere (§6)
        <SkeletonRows count={3} />
      ) : rows.length === 0 ? (
        <p className="tl-statement">{copy.effortEmpty}</p>
      ) : (
        <>
          <table className="tl-cal" aria-label={copy.historyEffortHeading}>
            <thead>
              <tr>
                {EFFORT_COLUMNS.map((column) => (
                  <th key={column.id} scope="col" className="tl-cal-head">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.ref} className="tl-cal-row">
                  {/* the session is the row's own head: a screen reader reads
                      "2 Dec · Upper A, Felt 7.0, Strength 16, …" as one fact */}
                  <th scope="row" className="tl-cal-session" data-label={copy.effortColSession}>
                    {row.label}
                  </th>
                  <td className="tl-cal-value" data-label={copy.effortColFelt}>
                    {row.felt}
                  </td>
                  <td className="tl-cal-value" data-label={copy.effortColStrength}>
                    {row.strength}
                  </td>
                  <td className="tl-cal-value" data-label={copy.effortColHr}>
                    {row.hr}
                  </td>
                  <td className="tl-cal-value" data-label={copy.effortColStrain}>
                    {row.strain}
                  </td>
                  <td className="tl-cal-value" data-label={copy.effortColDelta}>
                    {row.delta}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <ul className="tl-notes">
            <li className="tl-note">{copy.effortNoteDash}</li>
            <li className="tl-note">{copy.effortNoteDelta}</li>
            <li className="tl-note">{copy.effortNoteStrain}</li>
          </ul>

          <div className="tl-line">
            <h3 className="tl-line-head">{copy.effortLineHeading}</h3>
            {deltaLineReady(points) ? (
              <>
                <svg
                  className="tl-chart"
                  viewBox={`0 0 ${DELTA_VIEWBOX.width} ${DELTA_VIEWBOX.height}`}
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={caption}
                  data-testid="delta-line"
                >
                  {/* the zero rule: a match is the reference, not a target */}
                  <line
                    x1={0}
                    x2={DELTA_VIEWBOX.width}
                    y1={deltaZeroY(points)}
                    y2={deltaZeroY(points)}
                    stroke="var(--ink-soft)"
                    strokeWidth={1}
                    strokeDasharray="2 4"
                    vectorEffect="non-scaling-stroke"
                  />
                  {points.length === 1 ? (
                    <circle cx={50} cy={deltaZeroY(points)} r={2} fill="currentColor" />
                  ) : (
                    <polyline
                      points={deltaPolyline(points)}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.8}
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                </svg>
                <p className="tl-t13" data-testid="delta-caption">
                  {caption}
                </p>
              </>
            ) : (
              <p className="tl-t13" data-testid="delta-caption">
                {caption}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
