// /workouts/history — _what did I do?_ (`docs/plans/workouts-rebuild.md` §5
// History, §6 states, §9.2 copy budget).
//
// The screen is three things and nothing else: filter chips, a session row per
// receipt in the read (newest first), and the receipt that opens inside the row
// it belongs to. There is no per-session route — §11 keeps the receipt in place,
// which is why the expansion is local state and not a link.
//
// What it may not do, per the plan: no verdict, no percentage, no streak and no
// combined score. An unfinished session says `unfinished` and shows the sets it
// has; a finished one shows its sets and its stored work total. The effort
// calibration block of §5 is W8's card and is deliberately not drawn here.

import type { WorkoutHistoryFilter } from '@healthforge/shared/schemas';
import { useState } from 'react';
import { Icon } from '../../components/workouts/Icon';
import { trpc } from '../../lib/trpc';
import { copy } from './copy';
import { EffortCalibration } from './EffortCalibration';
import { HISTORY_FILTERS, HISTORY_LIMIT, type HistoryRow, historyRows } from './history';
import { ErrorRow, PageHead, SkeletonRows, staleLine } from './states';

/** /workouts/history — the receipts, at their own address. */
export function HistoryScreen(): React.ReactElement {
  const [filter, setFilter] = useState<WorkoutHistoryFilter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const history = trpc.workoutSessions.history.useQuery({ filter, limit: HISTORY_LIMIT });

  const rows = historyRows(history.data);
  const stale = staleLine(history.isError, history.dataUpdatedAt);
  const failed = history.isError && history.data === undefined;
  // §9.2 allows one page-level statement per screen: while the session read is
  // in flight or empty the screen states that fact alone, and the calibration
  // block joins it once there is a session to calibrate (W8)
  const showCalibration = !history.isPending && !failed && rows.length > 0;

  return (
    <div>
      <PageHead title={copy.historyHeading} aside={stale} />

      <fieldset className="tl-chips" aria-label={copy.historyHeading}>
        {HISTORY_FILTERS.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className="tl-chip"
            aria-pressed={filter === chip.id}
            onClick={() => {
              setFilter(chip.id);
              setOpen(null);
            }}
          >
            {chip.label}
          </button>
        ))}
      </fieldset>

      {failed ? (
        <ErrorRow
          text={copy.historyError}
          onRetry={() => {
            void history.refetch();
          }}
        />
      ) : history.isPending ? (
        <SkeletonRows count={5} />
      ) : rows.length === 0 ? (
        <p className="tl-statement">{copy.historyEmpty}</p>
      ) : (
        <ul className="tl-list">
          {rows.map((row) => (
            <li key={row.ref}>
              <SessionRow
                row={row}
                open={open === row.ref}
                onToggle={() => setOpen(open === row.ref ? null : row.ref)}
              />
              {open === row.ref ? <Receipt row={row} /> : null}
            </li>
          ))}
        </ul>
      )}

      {/* §5's order: chips, the receipts, then the effort calibration block —
          which is its own read, so a slow or failed calibration never hides the
          sessions (W8) */}
      {showCalibration ? <EffortCalibration /> : null}
    </div>
  );
}

/**
 * One session, closed. The row is the button: its accessible name is the whole
 * line — title, date, duration, set count — so a screen reader gets the value
 * without opening anything (§9.5).
 */
function SessionRow({
  row,
  open,
  onToggle,
}: {
  readonly row: HistoryRow;
  readonly open: boolean;
  readonly onToggle: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      className="tl-row"
      aria-expanded={open}
      aria-controls={`receipt-${row.ref}`}
      onClick={onToggle}
    >
      <Icon name="session" />
      <span className="tl-label">
        {row.title}
        {row.unfinished ? <span className="tl-tag">{copy.sessionUnfinished}</span> : null}
        {row.legacy ? <span className="tl-tag">{copy.historyLegacy}</span> : null}
      </span>
      <span className="tl-meta">{row.meta}</span>
      <span className="tl-value">{row.value}</span>
      <Icon name="chevron" className="tl-chevron" />
    </button>
  );
}

/**
 * The receipt: the session's totals, then every exercise slot with its sets in
 * the order they were stored. A set row is the table's own row — reps, load,
 * RIR — and the stored estimate beside it, which is null exactly when the model
 * had no basis (and then the basis line says which piece was missing).
 */
function Receipt({ row }: { readonly row: HistoryRow }): React.ReactElement {
  return (
    <div className="tl-receipt" id={`receipt-${row.ref}`}>
      <p className="tl-t13">{row.totals}</p>
      {row.receipt.map((exercise) => (
        <div key={exercise.key}>
          <div className="tl-receipt-ex">
            <span className="tl-label">{exercise.name}</span>
            <span className="tl-meta">{exercise.meta}</span>
          </div>
          {exercise.sets.map((set) => (
            <p key={set.key} className="tl-subrow">
              <span className="tl-index">{set.index}</span>
              <span className="tl-label">{set.text}</span>
              <span className="tl-meta">{set.estimate ?? ''}</span>
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}
