import { describe, expect, it } from 'vitest';

import { copy } from './copy';
import {
  bandSet,
  historyView,
  massSet,
  pendingSet,
  romMissingSet,
  sessionTree,
  slot,
} from './fixtures';
import {
  basisLine,
  estimateFor,
  HISTORY_FILTERS,
  historyRow,
  historyRows,
  loadWords,
  receiptFor,
  setRow,
} from './history';

/**
 * The card's first acceptance line: **receipts match the tables**.
 *
 * These are the receipts as pure values, so "the screen shows what the read
 * returns" is checked without a DOM: every logged set appears once, in stored
 * position order; the row's text is built only from fields the read carries; and
 * a value the tables do not hold (a force interval with no basis, a duration that
 * was never recorded) is an em dash or a named gap, never a zero.
 */

describe('a set row is the stored set', () => {
  it('prints reps, the band summary and RIR, then the stored interval', () => {
    const row = setRow(bandSet(), 0);
    expect(row.index).toBe('1');
    expect(row.text).toBe('8 reps · White single · 2 RIR');
    // 93.4 N = 21.0 lbf, 155.7 N = 35.0 lbf, 208.4 J rounded
    expect(row.estimate).toBe('est. 21–35 lbf · 208 J');
    expect(row.state).toBe('logged');
  });

  it('prints a mass set in pounds and never an interval for it', () => {
    const row = setRow(massSet(), 0);
    expect(row.text).toBe('5 reps · 45 lb · 1 RIR');
    // a mass set has no band interval: nothing to estimate, and nothing missing
    expect(row.estimate).toBeNull();
  });

  it('prints bodyweight as bodyweight, not as a zero load', () => {
    const row = setRow(massSet({ kg: 0, rir: null }), 0);
    expect(row.text).toBe('5 reps · bodyweight');
    expect(row.text).not.toContain('0 lb');
  });

  it('names the missing basis instead of printing a number', () => {
    const row = setRow(romMissingSet(), 0);
    expect(row.estimate).toBe(copy.setErrorRomMissing);
  });

  it('says `— not logged` for a pending set and `skipped` for a skipped one', () => {
    expect(setRow(pendingSet(), 0).text).toBe(copy.historyNotLogged);
    expect(setRow(pendingSet({ state: 'skipped' }), 0).text).toBe(copy.sessionSkipped);
    // neither carries an estimate: they have no actuals to estimate from
    expect(setRow(pendingSet(), 0).estimate).toBeNull();
  });

  it('keeps positions stable and 1-based in the index column', () => {
    const rows = [
      setRow(bandSet({ position: 0 }), 0),
      setRow(bandSet({ position: 1 }), 0),
      setRow(pendingSet({ position: 2 }), 0),
    ];
    expect(rows.map((row) => row.index)).toEqual(['1', '2', '3']);
    expect(rows.map((row) => row.key)).toEqual(['0:0', '0:1', '0:2']);
  });
});

describe('the load words', () => {
  it('prefers the stored band summary — it is not recomposed here', () => {
    expect(loadWords(bandSet())).toBe('White single');
    expect(loadWords(bandSet({ bandSummary: 'Yellow doubled' }))).toBe('Yellow doubled');
  });

  it('converts a stored mass to pounds and reports an absent load as null', () => {
    expect(loadWords(massSet())).toBe('45 lb');
    expect(loadWords(massSet({ kg: 0 }))).toBe('bodyweight');
    expect(loadWords(massSet({ kg: null, bandSummary: null }))).toBeNull();
  });
});

describe('the estimate', () => {
  it('is the stored snapshot, labelled `est.`', () => {
    expect(estimateFor(bandSet())).toBe('est. 21–35 lbf · 208 J');
  });

  it('explains every missing basis and stays silent on a mass set', () => {
    expect(estimateFor(romMissingSet())).toBe(copy.setErrorRomMissing);
    expect(estimateFor(bandSet({ force: null, forceBasis: 'spec_missing' }))).toBe(
      copy.setErrorSpecMissing,
    );
    expect(estimateFor(bandSet({ force: null, forceBasis: 'model_missing' }))).toBe(
      copy.setErrorModelMissing,
    );
    expect(estimateFor(massSet())).toBeNull();
  });

  it('has no fourth state: `complete` with no snapshot prints nothing', () => {
    expect(basisLine('complete')).toBeNull();
  });
});

describe('the receipt', () => {
  it('lists every exercise slot and every set, in stored order', () => {
    const session = sessionTree({
      exercises: [
        slot({
          position: 0,
          sets: [bandSet({ position: 0 }), romMissingSet({ position: 1 })],
        }),
        slot({ position: 1, name: 'Floor Press', sets: [massSet({ position: 0 })] }),
      ],
    });
    const receipt = receiptFor(session);
    expect(receipt.map((exercise) => exercise.name)).toEqual(['Z Press', 'Floor Press']);
    expect(receipt[0]?.sets.map((set) => set.text)).toEqual([
      '8 reps · White single · 2 RIR',
      '8 reps · White single · 2 RIR',
    ]);
    expect(receipt[1]?.sets).toHaveLength(1);
    // the prescription is printed verbatim, not summarised
    expect(receipt[0]?.meta).toBe('3 × 8');
  });

  it('falls back to the recorded set count when the slot carried no prescription', () => {
    const session = sessionTree({
      exercises: [slot({ targetSets: null, targetReps: null, sets: [bandSet()] })],
    });
    expect(receiptFor(session)[0]?.meta).toBe('1 set');
  });

  it('keeps a set the tables hold with no actuals as a row, not as an omission', () => {
    const session = sessionTree({
      exercises: [slot({ sets: [bandSet({ position: 0 }), pendingSet({ position: 1 })] })],
    });
    const sets = receiptFor(session)[0]?.sets ?? [];
    expect(sets).toHaveLength(2);
    expect(sets[1]?.text).toBe(copy.historyNotLogged);
  });
});

describe('the session row', () => {
  it('reads date · measured duration and the recorded set count', () => {
    const row = historyRow(
      sessionTree({
        exercises: [slot({ sets: [bandSet({ position: 0 }), bandSet({ position: 1 })] })],
      }),
    );
    expect(row.title).toBe('Upper A');
    expect(row.meta).toBe('2 Dec · 42 min');
    expect(row.value).toBe('2 sets');
    expect(row.totals).toBe('2 sets · est. 208 J');
    expect(row.unfinished).toBe(false);
  });

  it('prints an em dash for a session that recorded no duration', () => {
    expect(historyRow(sessionTree({ durationMin: null })).meta).toBe('2 Dec · —');
  });

  it('marks an open session unfinished and never summarises its work', () => {
    const row = historyRow(
      sessionTree({
        status: 'active',
        durationMin: null,
        exercises: [slot({ sets: [bandSet({ position: 0 }), pendingSet({ position: 1 })] })],
        workJ: 208.4,
      }),
    );
    expect(row.unfinished).toBe(true);
    expect(row.value).toBe('1 of 2 sets');
    // §6: an unfinished row carries no work total
    expect(row.totals).toBe('1 set');
  });

  it('carries the legacy flag the read reports, and nothing it does not', () => {
    expect(historyRow(sessionTree()).legacy).toBe(false);
    expect(historyRow(sessionTree({ legacy: true })).legacy).toBe(true);
  });
});

describe('the read → rows', () => {
  it('keeps the read order and returns nothing for an absent read', () => {
    const view = historyView([
      sessionTree({ ref: 'b', date: '2026-12-02', title: 'Upper A' }),
      sessionTree({ ref: 'a', date: '2026-11-30', title: 'Lower A' }),
    ]);
    expect(historyRows(view).map((row) => row.ref)).toEqual(['b', 'a']);
    expect(historyRows(undefined)).toEqual([]);
  });

  it('offers the three filters of §5 in reading order', () => {
    expect(HISTORY_FILTERS.map((chip) => chip.id)).toEqual(['all', 'complete', 'unfinished']);
    expect(HISTORY_FILTERS.map((chip) => chip.label)).toEqual(['All', 'Complete', 'Unfinished']);
  });
});
