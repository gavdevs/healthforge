// The micronutrient coverage view (spec §2.6): the day's (or week's) tracked
// amounts against the shipped FDA Daily Values table (shared
// utils/dailyValues.ts). Honest by construction — amounts come from log-time
// snapshots, so label-tier foods contribute exactly what their label carried
// and a nutrient nothing carried reports "not tracked", never a fake 0%.

import type { CoverageRow } from '@healthforge/shared/utils';
import {
  addDays,
  COVERAGE_HONESTY_NOTE,
  carriedCount,
  computeCoverage,
  DAILY_VALUES_BY_KEY,
  diffDays,
  scaleMicros,
  scalePer100g,
  sumMicroVectors,
  sumTotals,
  todayKey,
} from '@healthforge/shared/utils';

import type { Db } from '../../db/client';
import type { EntrySnapshot } from '../../db/schema';

export interface CoveragePayload {
  basis: 'day' | 'week';
  window: { start: string; end: string; days: number };
  rows: Array<CoverageRow & { reportCount: number }>;
  referenceCount: number;
  entryCount: number;
  carriedCount: number;
  honestyNote: string;
}

interface RawEntry {
  quantity_kind: 'grams' | 'portion' | 'quick';
  grams: number | null;
  snapshot: unknown;
  protein_g: number;
  fiber_g: number;
  sodium_mg: number;
}

function legacyQuickAmount(value: number): number | undefined {
  // A stored zero may have been the default, not a reported measurement.
  return value > 0 ? value : undefined;
}

function parseSnapshot(value: unknown): EntrySnapshot {
  if (typeof value !== 'string') return value as EntrySnapshot;
  try {
    return JSON.parse(value) as EntrySnapshot;
  } catch {
    return {
      name: '?',
      brand: null,
      provenance: 'user',
      nutrientCount: 0,
      per100g: null,
      micros: {},
    };
  }
}

/** Assemble coverage from log-time amounts and nutrient presence. */
function assemble(db: Db, from: string, to: string, basis: 'day' | 'week'): CoveragePayload {
  const raw = db.$client
    .prepare(
      'SELECT quantity_kind, grams, snapshot, protein_g, fiber_g, sodium_mg FROM diary_entries WHERE date >= ? AND date <= ?',
    )
    .all(from, to) as RawEntry[];

  let totals = sumTotals([]);
  let micros = sumMicroVectors([]);
  const carriedMicroKeys = new Set<string>();
  const reports = new Map<string, number>();
  const countReport = (key: string) => reports.set(key, (reports.get(key) ?? 0) + 1);

  for (const row of raw) {
    const snapshot = parseSnapshot(row.snapshot);
    if (row.quantity_kind === 'quick') {
      const quick = snapshot.quickNutrition;
      const protein = quick ? quick.proteinG : legacyQuickAmount(row.protein_g);
      const fiber = quick ? quick.fiberG : legacyQuickAmount(row.fiber_g);
      // Sodium presence was added after quickNutrition; older snapshots may
      // have a reported nonzero amount only in the totals column.
      const sodium = quick?.sodiumMg ?? legacyQuickAmount(row.sodium_mg);
      if (protein != null) {
        totals.proteinG += protein;
        countReport('protein');
      }
      if (fiber != null) {
        totals.fiberG += fiber;
        countReport('fiber');
      }
      if (sodium != null) {
        totals.sodiumMg += sodium;
        countReport('sodium');
      }
      continue;
    }
    if (row.grams === null || snapshot.per100g === null) continue;
    totals = sumTotals([totals, scalePer100g(snapshot.per100g, row.grams)]);
    micros = sumMicroVectors([micros, scaleMicros(snapshot.micros, row.grams)]);
    for (const key of Object.keys(snapshot.micros)) {
      carriedMicroKeys.add(key);
      const reference = DAILY_VALUES_BY_KEY.get(key);
      if (reference && !reference.core) countReport(key);
    }
    if (snapshot.per100g.proteinG != null) countReport('protein');
    if (snapshot.per100g.fiberG != null) countReport('fiber');
    if (snapshot.per100g.sodiumMg != null) countReport('sodium');
  }

  const carriedCore = {
    protein: reports.has('protein'),
    fiber: reports.has('fiber'),
    sodium: reports.has('sodium'),
  };

  let rows = computeCoverage({ totals, micros, carriedMicroKeys, carriedCore }).map((row) => ({
    ...row,
    reportCount: reports.get(row.key) ?? 0,
  }));
  const days = diffDays(to, from) + 1;
  if (basis === 'week' && days > 1) {
    // the week reports an average day — total ÷ window days, identical pct
    rows = rows.map((r) => ({ ...r, amount: r.amount / days, pct: r.pct / days }));
  }

  return {
    basis,
    window: { start: from, end: to, days },
    rows,
    referenceCount: rows.length,
    entryCount: raw.length,
    carriedCount: carriedCount(rows),
    honestyNote: COVERAGE_HONESTY_NOTE,
  };
}

/** The day's coverage (the diary page's panel). */
export function dayCoverage(db: Db, date: string): CoveragePayload {
  return assemble(db, date, date, 'day');
}

/** The 7-day window's coverage, averaged per day (the toggle's week mode). */
export function weekCoverage(db: Db, endDate = todayKey()): CoveragePayload {
  return assemble(db, addDays(endDate, -6), endDate, 'week');
}
