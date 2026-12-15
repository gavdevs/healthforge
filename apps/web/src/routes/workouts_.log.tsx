import type {
  BandAttachment,
  BandLadderView,
  BandOrientation,
  BandSpec,
  BandStack,
  BandStackItem,
  EquipmentView,
  LoggedExercise,
  LoggedSet,
  PlannedExercise,
  SessionDoor,
  UnitsDisplay,
  WorkoutSessionView,
} from '@healthforge/shared/schemas';
import {
  type BandForceBand,
  bandSetVolume,
  type ForceStackBand,
  formatNumber,
  kgToLb,
  lbToKg,
  MUSCLE_FAMILIES,
  type MuscleFamily,
  meanForceLbf,
  NEWTONS_PER_KG,
  setWork,
  stackRatedRangeLbf,
} from '@healthforge/shared/utils';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { EffortComparison } from '../components/EffortComparison';
import { HistoryRegion } from '../components/workouts/HistoryRegion';
import { TodayPanel } from '../components/workouts/TodayPanel';
// the Helios grammar is owned by the surfaces that use it, not by __root
import '../helios-workouts.css';
import { validateLogSearch } from '../features/workouts/logSearch';
import { localToday } from '../lib/dates';
import { doorKeyOf, readDoorKeys, rememberDoorKey } from '../lib/doorLedger';
import { trpc } from '../lib/trpc';
import { useUnitsDisplay } from '../lib/units';
import { type DoorKind, isFinisherExercise, type TodayDoor } from '../lib/workoutToday';

// The workout half (FR-10): Today (the three doors, the week, the if–then rows,
// band work) at the top of /workouts, the guided log as the #session region,
// the History surface as #history, and the how-to library that links each
// movement to its own card. Equipment moved to its own route (/workouts/equipment).
//
// This page is the approved Today surface (docs/design/helios-web/today.html):
// doors, week strip, if–then rows, band trend and where-things-are. The
// per-family tonnage chart and the per-exercise Epley/band series that used to
// sit under the guided log are not in that mockup and live nowhere else yet —
// they move to Progress as their own card rather than staying here (pages.md:
// /workouts shows doors, week, if–then, band trend, where-things-are).

/**
 * One set's editable draft. Each row owns its load kind and, for a band row,
 * its own stack/ROM — nothing is shared at the exercise level, so changing
 * one row can never rewrite another row's saved setup.
 */
interface SetDraft {
  reps: string;
  loadEdit?: { value: string; display: UnitsDisplay };
  rpe: string;
  rir: string;
  cadenceDown: string;
  cadencePause: string;
  cadenceUp: string;
  loadKind: 'weight' | 'bands';
  stack: BandStackItem[];
  /** the rep's elongation range, mm — optional (setup-only sets have none) */
  rom: string;
  actual: LoggedSet | undefined;
}

interface ExerciseDraft {
  name: string;
  target: PlannedExercise;
  sets: SetDraft[];
  logged: LoggedExercise | undefined;
}

/** localStorage key for the remembered ROM *prefill* of a fresh row. */
function romPrefKey(name: string): string {
  return `healthforge:rom:${name.toLowerCase()}`;
}

/** The body-height-derived default the owner corrects once per exercise. */
const DEFAULT_ROM_MM = 300;

/** "8-10" → 8; "45-60 s" → 45 — the prefill for a target's reps input. */
function firstNumber(text: string): string {
  const m = /\d+/.exec(text);
  return m !== null ? m[0] : '';
}

function fmtDate(key: string): string {
  return key.slice(5).replace('-', '/');
}

/** The engagement door value the pressed door offered. */
function sessionDoorFor(kind: DoorKind): SessionDoor {
  switch (kind) {
    case 'one-set':
    case 'rest-set':
      return 'one_set';
    case 'session':
      return 'planned';
    case 'finisher':
      return 'plan_plus_finisher';
  }
}

const prescriptionLoad =
  /(?<![\d.,])(\d+(?:\.\d+)?|\.\d+)(?:(\s*[-–—/]\s*|\s+to\s+)(\d+(?:\.\d+)?|\.\d+))?\s*(kgf?|lbf|lbs?)\b/gi;

function prescriptionText(text: string, display: UnitsDisplay): string {
  return text.replace(
    prescriptionLoad,
    (
      original: string,
      first: string,
      separator: string | undefined,
      last: string | undefined,
      token: string,
    ) => {
      const unit = token.toLowerCase().replace(/s$/, '');
      const metric = unit.startsWith('kg');
      if (metric === (display === 'metric')) return original;
      const convert = (value: string) => formatNumber((metric ? kgToLb : lbToKg)(Number(value)), 2);
      const range = last === undefined ? '' : `${separator}${convert(last)}`;
      const target = (metric ? 'lb' : 'kg') + (unit.endsWith('f') ? 'f' : '');
      return `${convert(first)}${range} ${target}`;
    },
  );
}

function targetLine(e: PlannedExercise, display: UnitsDisplay, ladderLabel?: string): string {
  return [
    `${e.sets} × ${e.repTarget}`,
    e.loadScheme && prescriptionText(e.loadScheme, display),
    e.rpeTarget != null && `RPE ${e.rpeTarget}`,
    ladderLabel,
  ]
    .filter(Boolean)
    .join(' · ');
}

function displayKg(kg: number, display: UnitsDisplay): number {
  return display === 'us' ? kgToLb(kg) : kg;
}

function bandRange(spec: BandSpec, display: UnitsDisplay): string {
  const min = formatNumber(displayKg(spec.minForceN / NEWTONS_PER_KG, display));
  const max = formatNumber(displayKg(spec.maxForceN / NEWTONS_PER_KG, display));
  return `${min}–${max} ${display === 'us' ? 'lbf' : 'kgf'} · estimate`;
}

function matchExercises(session: WorkoutSessionView): (LoggedExercise | undefined)[] {
  const planned = session.exercises;
  const matched: (LoggedExercise | undefined)[] = Array.from({ length: planned.length });
  const logged = session.log?.exercises ?? [];
  // Reserve explicit slots first; a legacy row must never steal one.
  for (const exercise of logged) {
    const index = exercise.exerciseIndex;
    if (index != null && planned[index] !== undefined) matched[index] = exercise;
  }
  for (const exercise of logged) {
    if (exercise.exerciseIndex != null) continue;
    const id = exercise.exerciseId;
    const byId =
      id == null
        ? -1
        : planned.findIndex((target, i) => matched[i] === undefined && target.exerciseId === id);
    if (byId >= 0) {
      matched[byId] = exercise;
      continue;
    }
    const name = exercise.name.trim().toLowerCase();
    const byName = planned.findIndex(
      (target, i) =>
        matched[i] === undefined &&
        (id == null || target.exerciseId == null) &&
        target.name.trim().toLowerCase() === name,
    );
    if (byName >= 0) matched[byName] = exercise;
  }
  return matched;
}

function matchSets(count: number, logged: LoggedSet[]): (LoggedSet | undefined)[] {
  const matched: (LoggedSet | undefined)[] = Array.from({ length: count });
  for (const set of logged) {
    const index = set.setIndex;
    if (index != null && index < count) matched[index] = set;
  }
  // Missing positions in legacy rows can't be recovered: use compact order.
  let next = 0;
  for (const set of logged) {
    if (set.setIndex != null) continue;
    while (matched[next] !== undefined) next += 1;
    if (next === count) break;
    matched[next] = set;
  }
  return matched;
}

/**
 * The form's starting values. A door prefill only ever touches a row with no
 * stored actual: a saved row always shows what was performed. Without a door
 * the prefill is the card's own — every row when the session is unlogged.
 */
function draftsFor(session: WorkoutSessionView, door: SessionDoor | null = null): ExerciseDraft[] {
  const matched = matchExercises(session);
  return session.exercises.map((target, i) => {
    const logged = matched[i];
    const actuals = matchSets(target.sets, logged?.sets ?? []);
    const prefill = (setIndex: number): boolean => {
      if (door === null) return session.log === null;
      if (door === 'one_set') return i === 0 && setIndex === 0;
      if (door === 'planned') return !isFinisherExercise(target);
      return true;
    };
    const sets: SetDraft[] = actuals.map((actual, setIndex) => {
      const equipment = actual?.equipment ?? null;
      return {
        actual,
        reps: actual ? String(actual.reps) : prefill(setIndex) ? firstNumber(target.repTarget) : '',
        rpe: String(
          actual?.rpe ??
            (actual === undefined && prefill(setIndex) ? (target.rpeTarget ?? '') : ''),
        ),
        rir: actual?.rir != null ? String(actual.rir) : '',
        cadenceDown: actual?.cadence?.downS != null ? String(actual.cadence.downS) : '',
        cadencePause: actual?.cadence?.pauseS != null ? String(actual.cadence.pauseS) : '',
        cadenceUp: actual?.cadence?.upS != null ? String(actual.cadence.upS) : '',
        // each row's own stored load kind — never an exercise-wide mode
        loadKind: equipment == null ? 'weight' : 'bands',
        stack: equipment?.stack.map((band) => ({ ...band })) ?? [],
        // a saved setup keeps its own ROM (even "none"); the remembered
        // default only prefills a row switched to bands
        rom: equipment?.romMm != null ? String(equipment.romMm) : '',
      };
    });
    return { name: target.name, target, sets, logged };
  });
}

function parseNum(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function setLoadKg(set: SetDraft): number | null {
  if (set.loadEdit === undefined) return set.actual?.kg ?? null;
  const value = parseNum(set.loadEdit.value);
  return value !== null && set.loadEdit.display === 'us' ? lbToKg(value) : value;
}

function setLoadValue(set: SetDraft, display: UnitsDisplay): string {
  if (set.loadEdit?.display === display) return set.loadEdit.value;
  const kg = setLoadKg(set);
  if (kg === null) return '';
  return String(display === 'us' ? Math.round(kgToLb(kg) * 100) / 100 : kg);
}

/** This row's payload stack — a setup without ROM still records the bands. */
function draftStack(set: SetDraft): BandStack | null {
  if (set.loadKind !== 'bands' || set.stack.length === 0) return null;
  const romMm = parseNum(set.rom);
  return { romMm: romMm !== null && romMm > 0 ? romMm : null, stack: set.stack };
}

function enteredReps(s: SetDraft, bands: boolean): number | null {
  const reps = parseNum(s.reps);
  // Keep the web's weight-mode rule for a new zero, but never erase a saved miss.
  return reps === 0 && !bands && s.actual?.reps !== 0 ? null : reps;
}

type EquipmentItem = EquipmentView;

const ORIENTATION_LABEL: Record<BandOrientation, string> = {
  longways: 'longways',
  shortways: 'shortways',
  unknown: 'unknown',
  not_applicable: 'not applicable',
};

const ATTACHMENT_LABEL: Record<BandAttachment, string> = {
  bar: 'bar',
  handle: 'handle',
  plate: 'plate',
  foot: 'foot',
  door_anchor: 'door anchor',
  rope: 'rope',
  other: 'other',
  unknown: 'unknown',
  not_applicable: 'not applicable',
};

/** The collapsed one-line setup summary for a row. */
function bandSetupSummary(
  stack: ReadonlyArray<BandStackItem>,
  equipmentList: EquipmentItem[],
): string {
  if (stack.length === 0) return 'no bands selected';
  return stack
    .map((band) => {
      const label =
        equipmentList.find((item) => item.id === band.equipmentId)?.label ??
        `band ${band.equipmentId}`;
      const parts = [`${label} ${band.doubled ? 'doubled' : 'single'}`];
      if (band.orientation != null) parts.push(ORIENTATION_LABEL[band.orientation]);
      if (band.attachment != null) parts.push(ATTACHMENT_LABEL[band.attachment]);
      if (band.spacers != null)
        parts.push(`${band.spacers} spacer${band.spacers === 1 ? '' : 's'}`);
      return parts.join(' · ');
    })
    .join(' + ');
}

/**
 * One set's live volume preview — an estimate from the band specs, the
 * identical math the service applies at log time. Returns null unless ROM
 * exists and every selected band resolves: a partial stack would undercount.
 */
function setPreviewJ(
  equipment: BandStack | null | undefined,
  equipmentList: EquipmentItem[],
  reps: number,
): number | null {
  if (equipment == null || reps <= 0) return null;
  const romMm = equipment.romMm;
  if (romMm == null || romMm <= 0) return null;
  const byId = new Map(
    equipmentList
      .filter((band) => band.kind === 'band')
      .map((band) => [band.id, band.bandSpec as BandSpec | null] as const),
  );
  const stack: Array<{ band: BandSpec; doubled: boolean }> = [];
  for (const pick of equipment.stack) {
    const spec = byId.get(pick.equipmentId);
    if (spec == null) return null;
    stack.push({ band: spec, doubled: pick.doubled });
  }
  if (stack.length === 0) return null;
  return bandSetVolume(stack, romMm, reps);
}

/**
 * The honest basis check: a selected band with no force spec is not zero
 * joules, it is missing data. The server stores `volumeJ: null` for it.
 */
function stackHasMissingSpec(
  stack: ReadonlyArray<BandStackItem>,
  equipmentList: EquipmentItem[],
): boolean {
  const byId = new Map(equipmentList.map((item) => [item.id, item]));
  return stack.some((pick) => {
    const item = byId.get(pick.equipmentId);
    return item === undefined || item.kind !== 'band' || item.bandSpec == null;
  });
}

function previewLabel(set: SetDraft, equipmentList: EquipmentItem[]): string {
  if (set.loadKind !== 'bands') return '—';
  if (set.stack.length === 0) return 'no bands selected';
  if (stackHasMissingSpec(set.stack, equipmentList)) return 'force spec missing';
  const preview = setPreviewJ(draftStack(set), equipmentList, parseNum(set.reps) ?? 0);
  return preview == null
    ? 'estimate unavailable — setup recorded'
    : `≈${Math.round(preview * 100) / 100} J — estimate, from band specs`;
}

// ---- the v2 derived force model (docs/band-equipment.md § "v2") ----
//
// Imperial only: lbf, in, in·lbf. The curve and its calibration live in
// packages/shared/src/utils/bandForce.ts — the identical module the server's
// `equipment.bandForce` read and Coach's `band_force` tool run, so the logger
// preview and a quoted number cannot drift apart.

/** The stored ROM is millimetres; the model takes inches. One boundary, one place. */
function romInFromMm(romMm: number): number {
  return romMm / 25.4;
}

/**
 * A row as the model sees it, or null when the band carries no published rating
 * to calibrate C from (a hand-typed band) or is not a band at all.
 */
function modelledBand(item: EquipmentItem): BandForceBand | null {
  if (item.kind !== 'band') return null;
  const { stiffnessLbf, lambdaHi, lambdaLo, lengthIn } = item;
  if (stiffnessLbf == null || lambdaHi == null || lambdaLo == null || lengthIn == null) return null;
  return { stiffnessLbf, lambdaHi, lambdaLo, restLengthIn: lengthIn };
}

/**
 * A band is pickable when either force basis exists: P18's owner-entered spec
 * (joules) or the v2 curve (lbf). A seeded band has only the latter, and before
 * v2 that made the whole inventory unselectable in the logger.
 */
function hasForceBasis(item: EquipmentItem): boolean {
  return item.bandSpec != null || modelledBand(item) !== null;
}

/**
 * The v2 estimate for one set: the stroke's mean force (lbf) and the set's work
 * (in·lbf). Null unless the ROM is entered and every picked band is modelled —
 * a partial stack would undercount, exactly as P18's preview refuses to.
 */
function bandForceEstimate(
  equipment: BandStack | null | undefined,
  equipmentList: EquipmentItem[],
  reps: number,
): { meanForceLbf: number; workTotalInLbf: number } | null {
  if (equipment == null) return null;
  const romMm = equipment.romMm;
  if (romMm == null || romMm <= 0 || equipment.stack.length === 0) return null;
  const byId = new Map(equipmentList.map((item) => [item.id, item] as const));
  const stack: ForceStackBand[] = [];
  for (const pick of equipment.stack) {
    const item = byId.get(pick.equipmentId);
    const band = item === undefined ? null : modelledBand(item);
    if (band == null) return null;
    stack.push({ band, doubled: pick.doubled });
  }
  const romIn = romInFromMm(romMm);
  return {
    meanForceLbf: meanForceLbf(stack, romIn),
    workTotalInLbf: setWork(stack, romIn, Math.max(0, reps)),
  };
}

/** The honesty sentence behind the `title` on every v2 number in the logger. */
const BAND_FORCE_ESTIMATE_TITLE =
  'Two models, kept apart: the joules figure comes from the P18 owner-entered spec. ' +
  'lbf and in·lbf come from the v2 derived curve F = C·(λ − 1/λ²), calibrated to the ' +
  'published rating at 3× rest — no manufacturer force curve exists. λ_lo 1.765 is the ' +
  'ratio-derived half-force root, not a rig measurement.';

/** "est. mean 72.1 lbf · 14,411 in·lbf this set — v2 derived curve, not the P18 spec" */
function bandForceEstimateLabel(estimate: {
  meanForceLbf: number;
  workTotalInLbf: number;
}): string {
  const mean = formatNumber(estimate.meanForceLbf, 1);
  const work = formatNumber(estimate.workTotalInLbf, 0);
  return `est. mean ${mean} lbf · ${work} in·lbf this set — v2 derived curve, not the P18 spec`;
}

/** The picker's one-line range for a band: the P18 spec when entered, else the est. curve. */
function pickerRangeLabel(item: EquipmentItem, display: UnitsDisplay): string {
  const spec = item.bandSpec;
  if (spec != null) return bandRange(spec, display);
  const band = modelledBand(item);
  if (band == null) return 'no force basis';
  const range = stackRatedRangeLbf([{ band, doubled: false }]);
  return `est. ${formatNumber(range.minLbf, 0)}–${formatNumber(range.maxLbf, 0)} lbf`;
}

/**
 * The v2 readout under one band set row: the stroke's mean force and the set's
 * work in in·lbf, beside the P18 joule estimate and never merged with it.
 * Renders nothing until a stack and a ROM make the question answerable.
 */
function BandForceEstimateLine({
  set,
  equipmentList,
}: {
  set: SetDraft;
  equipmentList: EquipmentItem[];
}): React.ReactElement | null {
  if (set.loadKind !== 'bands') return null;
  const estimate = bandForceEstimate(draftStack(set), equipmentList, parseNum(set.reps) ?? 0);
  if (estimate === null) return null;
  return (
    <p className="mt-0.5 pl-9 text-[0.55rem] text-ink-soft" title={BAND_FORCE_ESTIMATE_TITLE}>
      {bandForceEstimateLabel(estimate)}
    </p>
  );
}

function SessionForm({
  session,
  planId,
  display,
  door,
  ladderLabelById,
  onSaved,
  onLogged,
}: {
  session: WorkoutSessionView;
  planId: number;
  display: UnitsDisplay;
  /** the door the owner pressed, or null when the card was opened directly */
  door: SessionDoor | null;
  ladderLabelById: ReadonlyMap<number, string>;
  onSaved: () => void;
  onLogged: (date: string, completedSets: number, wasLogged: boolean, wasDone: boolean) => void;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const log = trpc.workouts.log.useMutation({
    onSuccess: (savedLog) => {
      void utils.workouts.active.invalidate();
      void utils.workouts.logs.invalidate();
      void utils.weekly.summary.invalidate();
      onSaved();
      // the day's own record: what the server stored after this save, and
      // whether the day was already logged/finished before it
      onLogged(
        savedLog.date,
        savedLog.exercises.reduce((total, exercise) => total + exercise.sets.length, 0),
        session.log !== null,
        session.done,
      );
    },
  });
  const [drafts, setDrafts] = useState<ExerciseDraft[]>(() => draftsFor(session, door));
  const [duration, setDuration] = useState(
    session.log?.durationMin != null ? String(session.log.durationMin) : '',
  );
  const [notes, setNotes] = useState(session.log?.notes ?? '');
  const equipmentQuery = trpc.equipment.list.useQuery();
  const equipmentList = equipmentQuery.data ?? [];

  const [openSetup, setOpenSetup] = useState<Record<string, boolean>>({});

  const filled = drafts.some((d) =>
    d.sets.some(
      (s) =>
        (s.loadKind !== 'bands' || s.stack.length > 0) &&
        enteredReps(s, s.loadKind === 'bands') !== null,
    ),
  );

  const cadenceOf = (s: SetDraft): NonNullable<LoggedSet['cadence']> | null => {
    const downS = parseNum(s.cadenceDown);
    const pauseS = parseNum(s.cadencePause);
    const upS = parseNum(s.cadenceUp);
    if (downS === null && pauseS === null && upS === null) return null;
    return { downS, pauseS, upS };
  };

  const save = (): void => {
    const exercises = drafts.flatMap((d, exerciseIndex) => {
      let rememberedRom: number | null = null;
      const sets = d.sets.flatMap((s, setIndex) => {
        const equipment = s.loadKind === 'bands' ? draftStack(s) : null;
        // A band row without a picked band must not become a weight log.
        if (s.loadKind === 'bands' && equipment === null) return [];
        const reps = enteredReps(s, equipment != null);
        if (reps === null) return [];
        const rir = parseNum(s.rir);
        const cadence = cadenceOf(s);
        if (equipment?.romMm != null) rememberedRom = equipment.romMm;
        return [
          {
            setIndex,
            reps: Math.round(reps),
            kg: equipment != null ? 0 : (setLoadKg(s) ?? 0),
            rpe: parseNum(s.rpe),
            ...(rir !== null ? { rir } : {}),
            ...(cadence !== null ? { cadence } : {}),
            ...(equipment != null ? { equipment } : {}),
          },
        ];
      });
      if (sets.length === 0) return [];
      // The remembered ROM is only a prefill for a future fresh row.
      if (rememberedRom !== null) localStorage.setItem(romPrefKey(d.name), String(rememberedRom));
      return [
        {
          exerciseIndex,
          name: d.logged?.name ?? d.name,
          exerciseId: (d.logged !== undefined ? d.logged.exerciseId : d.target.exerciseId) ?? null,
          sets,
        },
      ];
    });
    if (exercises.length === 0) return;
    log.mutate({
      date: session.log?.date ?? session.date,
      planId,
      weekIndex: session.weekIndex,
      sessionIndex: session.sessionIndex,
      sessionTitle: session.log?.sessionTitle ?? session.title,
      exercises,
      durationMin: parseNum(duration),
      notes: notes.trim() === '' ? null : notes,
    });
  };

  const updateSet = (ei: number, si: number, patch: Partial<SetDraft>): void => {
    setDrafts((prev) =>
      prev.map((d, i) =>
        i === ei ? { ...d, sets: d.sets.map((s, j) => (j === si ? { ...s, ...patch } : s)) } : d,
      ),
    );
  };

  const patchSet = (ei: number, si: number, fn: (s: SetDraft) => SetDraft): void => {
    setDrafts((prev) =>
      prev.map((d, i) =>
        i === ei ? { ...d, sets: d.sets.map((s, j) => (j === si ? fn(s) : s)) } : d,
      ),
    );
  };

  const updateBand = (
    ei: number,
    si: number,
    equipmentId: number,
    patch: Partial<BandStackItem>,
  ): void => {
    patchSet(ei, si, (s) => ({
      ...s,
      stack: s.stack.map((band) =>
        band.equipmentId === equipmentId ? { ...band, ...patch } : band,
      ),
    }));
  };

  const toggleBand = (ei: number, si: number, equipmentId: number): void => {
    patchSet(ei, si, (s) => {
      const picked = s.stack.some((band) => band.equipmentId === equipmentId);
      return {
        ...s,
        stack: picked
          ? s.stack.filter((band) => band.equipmentId !== equipmentId)
          : [...s.stack, { equipmentId, doubled: false }],
      };
    });
  };

  /** Copy the previous row's setup into this row's editable draft only. */
  const copyPreviousSetup = (ei: number, si: number): void => {
    patchSet(ei, si, (s) => {
      const previous = drafts[ei]?.sets[si - 1];
      if (previous === undefined) return s;
      return {
        ...s,
        loadKind: previous.loadKind,
        stack: previous.stack.map((band) => ({ ...band })),
        rom: previous.rom,
      };
    });
  };

  const setLoadKind = (ei: number, si: number, loadKind: SetDraft['loadKind']): void => {
    patchSet(ei, si, (s) => ({
      ...s,
      loadKind,
      rom:
        loadKind === 'bands' && s.rom.trim() === ''
          ? (localStorage.getItem(romPrefKey(drafts[ei]?.name ?? '')) ?? String(DEFAULT_ROM_MM))
          : s.rom,
    }));
  };

  const setupOpen = (ei: number, si: number) => openSetup[`${ei}:${si}`] === true;

  return (
    <div className="mt-2 space-y-3 border-t border-line/60 pt-3">
      {drafts.map((d, ei) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the planned position is the stable exercise identity
        <div key={ei} className="rounded-ui bg-paper p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium">{d.name}</span>
            <span className="text-[0.65rem] text-ink-soft">
              {targetLine(
                d.target,
                display,
                d.target.ladderStepId != null
                  ? ladderLabelById.get(d.target.ladderStepId)
                  : undefined,
              )}
            </span>
          </div>
          {d.target.notes != null && (
            <p className="mt-0.5 text-[0.65rem] text-ink-soft">
              {prescriptionText(d.target.notes, display)}
            </p>
          )}
          <div className="mt-2 space-y-1.5">
            {d.sets.map((s, si) => (
              // set rows are positional by design (Set 1…Set N, never
              // reordered) and their draft values mutate while typing — a
              // value-derived key would remount the focused input
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: positional set-group rows never reorder; a value-derived key would remount the focused input mid-typing
                key={`${d.name}:${si}`}
                className="rounded-ui border border-line/60 p-1.5 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="w-9 shrink-0 text-ink-soft">set {si + 1}</span>
                  <button
                    type="button"
                    aria-label={`set ${si + 1} setup`}
                    aria-expanded={setupOpen(ei, si)}
                    onClick={() =>
                      setOpenSetup((prev) => ({
                        ...prev,
                        [`${ei}:${si}`]: !setupOpen(ei, si),
                      }))
                    }
                    className="min-w-0 flex-1 truncate text-left text-[0.6rem] text-ink-soft"
                  >
                    {s.loadKind === 'bands' ? bandSetupSummary(s.stack, equipmentList) : 'weight'}
                  </button>
                  <label className="flex flex-1 items-center gap-1">
                    <span className="text-[0.6rem] text-ink-soft">reps</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={500}
                      value={s.reps}
                      onChange={(e) => updateSet(ei, si, { reps: e.target.value })}
                      className="w-full rounded-ui border border-line bg-card px-2 py-1 text-right font-quant focus:border-pulse focus:outline-none"
                    />
                  </label>
                  {s.loadKind === 'weight' ? (
                    <label className="flex flex-1 items-center gap-1">
                      <span className="text-[0.6rem] text-ink-soft">
                        {display === 'us' ? 'lb' : 'kg'}
                      </span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={display === 'us' ? kgToLb(600) : 600}
                        step="any"
                        value={setLoadValue(s, display)}
                        onChange={(e) =>
                          updateSet(ei, si, { loadEdit: { value: e.target.value, display } })
                        }
                        className="w-full rounded-ui border border-line bg-card px-2 py-1 text-right font-quant focus:border-pulse focus:outline-none"
                      />
                    </label>
                  ) : (
                    <span className="flex flex-1 items-center gap-1 text-[0.6rem] text-ink-soft">
                      {previewLabel(s, equipmentList)}
                    </span>
                  )}
                  <label className="flex w-16 shrink-0 items-center gap-1">
                    <span className="text-[0.6rem] text-ink-soft">rir</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={10}
                      step="any"
                      value={s.rir}
                      onChange={(e) => updateSet(ei, si, { rir: e.target.value })}
                      className="w-full rounded-ui border border-line bg-card px-2 py-1 text-right font-quant focus:border-pulse focus:outline-none"
                    />
                  </label>
                  <label className="flex w-20 shrink-0 items-center gap-1">
                    <span className="text-[0.6rem] text-ink-soft">rpe</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={1}
                      max={10}
                      step="any"
                      value={s.rpe}
                      onChange={(e) => updateSet(ei, si, { rpe: e.target.value })}
                      className="w-full rounded-ui border border-line bg-card px-2 py-1 text-right font-quant focus:border-pulse focus:outline-none"
                    />
                  </label>
                </div>
                <BandForceEstimateLine set={s} equipmentList={equipmentList} />
                {/* a saved row's own stored setup, rendered read-only */}
                {s.actual?.equipment != null && (
                  <p className="mt-0.5 pl-9 text-[0.55rem] text-ink-soft">
                    saved setup: {bandSetupSummary(s.actual.equipment.stack, equipmentList)}
                  </p>
                )}
                {setupOpen(ei, si) && (
                  <div className="mt-1.5 space-y-1.5 rounded-ui bg-card p-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[0.65rem] text-ink-soft">
                      <label className="flex items-center gap-1">
                        load
                        <select
                          aria-label={`set ${si + 1} load kind`}
                          value={s.loadKind}
                          onChange={(e) =>
                            setLoadKind(ei, si, e.target.value as SetDraft['loadKind'])
                          }
                          className="rounded-ui border border-line bg-card px-1.5 py-0.5"
                        >
                          <option value="weight">weight</option>
                          <option value="bands">bands</option>
                        </select>
                      </label>
                      {si > 0 && (
                        <button
                          type="button"
                          onClick={() => copyPreviousSetup(ei, si)}
                          className="rounded-ui border border-line px-2 py-0.5"
                        >
                          copy previous set&apos;s setup
                        </button>
                      )}
                    </div>

                    {s.loadKind === 'bands' && (
                      <>
                        {equipmentList.filter((band) => band.kind === 'band' && hasForceBasis(band))
                          .length === 0 && (
                          <p className="text-[0.65rem] text-ink-soft">
                            no band with a force basis yet — add the band’s printed rating on the
                            equipment page (/workouts/equipment)
                          </p>
                        )}
                        <div className="space-y-1">
                          {equipmentList
                            .filter((band) => band.kind === 'band' && hasForceBasis(band))
                            .map((band) => {
                              const picked = s.stack.find((item) => item.equipmentId === band.id);
                              return (
                                <div key={band.id} className="py-0.5">
                                  <label className="flex items-center gap-1.5 text-xs">
                                    <input
                                      type="checkbox"
                                      checked={picked !== undefined}
                                      onChange={() => toggleBand(ei, si, band.id)}
                                    />
                                    <span>
                                      {band.label}{' '}
                                      <span className="text-[0.6rem] text-ink-soft">
                                        ({pickerRangeLabel(band, display)})
                                      </span>
                                    </span>
                                  </label>
                                  {picked !== undefined && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-5 text-[0.65rem] text-ink-soft">
                                      <label className="flex items-center gap-1">
                                        <input
                                          type="checkbox"
                                          aria-label={`band ${band.label} doubled`}
                                          checked={picked.doubled}
                                          onChange={() =>
                                            updateBand(ei, si, band.id, {
                                              doubled: !picked.doubled,
                                            })
                                          }
                                        />
                                        doubled
                                      </label>
                                      <label className="flex items-center gap-1">
                                        orientation
                                        <select
                                          aria-label={`band ${band.label} orientation`}
                                          value={picked.orientation ?? ''}
                                          onChange={(e) =>
                                            updateBand(ei, si, band.id, {
                                              orientation:
                                                e.target.value === ''
                                                  ? undefined
                                                  : (e.target.value as BandOrientation),
                                            })
                                          }
                                          className="rounded-ui border border-line bg-card px-1 py-0.5"
                                        >
                                          <option value="">not recorded</option>
                                          {Object.entries(ORIENTATION_LABEL).map(
                                            ([value, label]) => (
                                              <option key={value} value={value}>
                                                {label}
                                              </option>
                                            ),
                                          )}
                                        </select>
                                      </label>
                                      <label className="flex items-center gap-1">
                                        attachment
                                        <select
                                          aria-label={`band ${band.label} attachment`}
                                          value={picked.attachment ?? ''}
                                          onChange={(e) =>
                                            updateBand(ei, si, band.id, {
                                              attachment:
                                                e.target.value === ''
                                                  ? undefined
                                                  : (e.target.value as BandAttachment),
                                            })
                                          }
                                          className="rounded-ui border border-line bg-card px-1 py-0.5"
                                        >
                                          <option value="">not recorded</option>
                                          {Object.entries(ATTACHMENT_LABEL).map(
                                            ([value, label]) => (
                                              <option key={value} value={value}>
                                                {label}
                                              </option>
                                            ),
                                          )}
                                        </select>
                                      </label>
                                      <label className="flex items-center gap-1">
                                        spacers
                                        <input
                                          type="number"
                                          inputMode="numeric"
                                          min={0}
                                          max={8}
                                          aria-label={`band ${band.label} spacers`}
                                          value={picked.spacers ?? ''}
                                          onChange={(e) =>
                                            updateBand(ei, si, band.id, {
                                              spacers:
                                                e.target.value === ''
                                                  ? undefined
                                                  : Number(e.target.value),
                                            })
                                          }
                                          className="w-12 rounded-ui border border-line bg-card px-1 py-0.5 text-right font-quant"
                                        />
                                      </label>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                        </div>
                        <label className="flex items-center gap-1.5 text-[0.65rem] text-ink-soft">
                          rom mm
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={5000}
                            aria-label={`set ${si + 1} rom mm`}
                            value={s.rom}
                            onChange={(e) => updateSet(ei, si, { rom: e.target.value })}
                            className="w-20 rounded-ui border border-line bg-card px-2 py-1 text-right font-quant"
                          />
                        </label>
                        {s.stack.length > 0 && (parseNum(s.rom) ?? 0) <= 0 && (
                          <p className="text-[0.6rem] text-rose">
                            rom missing — volume needs the sweep range, nothing is guessed
                          </p>
                        )}
                      </>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 text-[0.65rem] text-ink-soft">
                      cadence s
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={30}
                        step="any"
                        aria-label={`set ${si + 1} down s`}
                        placeholder="down"
                        value={s.cadenceDown}
                        onChange={(e) => updateSet(ei, si, { cadenceDown: e.target.value })}
                        className="w-14 rounded-ui border border-line bg-card px-1 py-0.5 text-right font-quant"
                      />
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={30}
                        step="any"
                        aria-label={`set ${si + 1} pause s`}
                        placeholder="pause"
                        value={s.cadencePause}
                        onChange={(e) => updateSet(ei, si, { cadencePause: e.target.value })}
                        className="w-14 rounded-ui border border-line bg-card px-1 py-0.5 text-right font-quant"
                      />
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={30}
                        step="any"
                        aria-label={`set ${si + 1} up s`}
                        placeholder="up"
                        value={s.cadenceUp}
                        onChange={(e) => updateSet(ei, si, { cadenceUp: e.target.value })}
                        className="w-14 rounded-ui border border-line bg-card px-1 py-0.5 text-right font-quant"
                      />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}

      <div className="flex gap-2 text-xs">
        <label className="flex flex-1 items-center gap-1.5">
          <span className="text-[0.65rem] text-ink-soft">minutes</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={600}
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            placeholder="55"
            className="w-24 rounded-ui border border-line bg-card px-2 py-1.5 text-right font-quant focus:border-pulse focus:outline-none"
          />
        </label>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="notes"
          className="min-w-32 flex-1 rounded-ui border border-line bg-card px-2 py-1.5 focus:border-pulse focus:outline-none"
          aria-label="session notes"
        />
      </div>

      {log.isError && <p className="text-xs text-rose">{log.error.message}</p>}

      <button
        type="button"
        disabled={!filled || log.isPending}
        onClick={save}
        className="w-full rounded-ui bg-pulse py-2.5 font-medium text-white disabled:opacity-40"
      >
        {log.isPending ? 'saving…' : session.done ? 'replace this log' : 'log this session'}
      </button>
      <p className="text-center text-[0.6rem] text-ink-soft">
        empty set rows are dropped; re-logging replaces the session's one log row
      </p>
    </div>
  );
}

function actualsSummary(exercises: LoggedExercise[], display: UnitsDisplay): string {
  const imperial = display === 'us';
  return exercises
    .map((e) => {
      const showPositions = e.sets.some((s, i) => s.setIndex != null && s.setIndex !== i);
      const sets = e.sets.map((s) => {
        const position = showPositions && s.setIndex != null ? `set ${s.setIndex + 1}: ` : '';
        if (s.equipment == null) {
          if (s.kg === 0) return `${position}${s.reps} reps`;
          const load = formatNumber(imperial ? kgToLb(s.kg) : s.kg);
          return `${position}${s.reps}×${load} ${imperial ? 'lb' : 'kg'}`;
        }
        if (s.volumeJ == null) return `${position}${s.reps} reps`;
        const forceKgf = s.meanForceN == null ? null : s.meanForceN / NEWTONS_PER_KG;
        const mean =
          forceKgf === null
            ? ''
            : `, mean ${formatNumber(imperial ? kgToLb(forceKgf) : forceKgf)} ${imperial ? 'lbf' : 'kgf'}`;
        return `${position}${s.reps} reps (${Math.round(s.volumeJ)} J${mean} — estimate, from band specs)`;
      });
      return `${e.name} ${sets.join(' / ')}`;
    })
    .join(' · ');
}

function SessionCard({
  session,
  planId,
  open,
  door,
  onToggle,
  onLogged,
  display,
  ladderLabelById,
}: {
  session: WorkoutSessionView;
  planId: number;
  open: boolean;
  /** the door that opened this session, null when the card itself did */
  door: SessionDoor | null;
  onToggle: () => void;
  onLogged: (date: string, completedSets: number, wasLogged: boolean, wasDone: boolean) => void;
  display: UnitsDisplay;
  ladderLabelById: ReadonlyMap<number, string>;
}): React.ReactElement {
  return (
    <div
      className={`rounded-ui border bg-card p-4 ${
        session.isToday ? 'border-pulse' : 'border-line'
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-baseline justify-between gap-2 text-left"
      >
        <span>
          <span className="font-display font-semibold">{session.title}</span>
          {session.isToday && (
            <span className="ml-1.5 rounded-ui bg-pulse/10 px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase text-pulse-deep">
              today
            </span>
          )}
          <span className="ml-2 text-xs text-ink-soft">{fmtDate(session.date)}</span>
        </span>
        {session.done ? (
          <span className="shrink-0 rounded-ui bg-emerald-100 px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wide text-emerald-800">
            ✓ done
          </span>
        ) : session.due ? null : (
          <span className="shrink-0 text-[0.6rem] text-ink-soft">upcoming</span>
        )}
      </button>

      {session.done && session.log !== null && !open && (
        <p className="mt-1.5 text-xs text-ink-soft">
          {actualsSummary(session.log.exercises, display)}
          {session.log.durationMin != null ? ` · ${Math.round(session.log.durationMin)} min` : ''}
        </p>
      )}

      {open && (
        // a door press starts a fresh draft set even when the form is open
        <SessionForm
          key={door ?? 'manual'}
          session={session}
          planId={planId}
          display={display}
          door={door}
          ladderLabelById={ladderLabelById}
          onSaved={onToggle}
          onLogged={onLogged}
        />
      )}
    </div>
  );
}

export const Route = createFileRoute('/workouts_/log')({
  validateSearch: validateLogSearch,
  component: WorkoutsPage,
});

function WorkoutsPage(): React.ReactElement {
  const display = useUnitsDisplay();
  const active = trpc.workouts.active.useQuery(undefined);
  const compare = trpc.hc.compare.useQuery({ days: 28 });

  // Local engagement instrumentation: an app open once per mount, and the
  // set/finish events derived from what the logger already saved. No external
  // call is made; the mutation writes the household's own SQLite file. Every
  // recorded event refreshes the debug panel, so it shows what the page just
  // wrote instead of waiting for a reload.
  const utils = trpc.useUtils();
  const engagement = trpc.engagement.record.useMutation({
    onSuccess: () => {
      void utils.engagement.rollup.invalidate();
      void utils.engagement.recent.invalidate();
    },
  });
  // A door press is the one door_chosen source: one event per press, and the
  // debug panel's two reads refetch what it added.
  const doorRecord = trpc.engagement.record.useMutation({
    onSuccess: () => {
      void utils.engagement.rollup.invalidate();
      void utils.engagement.recent.invalidate();
    },
  });
  const openedAt = useRef(Date.now());
  const appOpenSent = useRef(false);
  const firstSetDays = useRef(new Set<string>());
  const finishedDays = useRef(new Set<string>());

  useEffect(() => {
    if (appOpenSent.current) return;
    appOpenSent.current = true;
    engagement.mutate({ device: 'web', at: Date.now(), kind: 'app_open' });
  }, [engagement]);
  // the owner's band ladder: the rungs, the rung the newest logged band set sits
  // on, and the next step — plan rows that name a rung read their label here
  const ladder = trpc.equipment.ladder.useQuery(undefined);

  // A door press arrives as search params on the transitional /workouts/log
  // address; they seed the same state the old in-place doors set, so the log
  // still opens prefilled to the door that was offered.
  // `shouldThrow: false`: the route-level suites render the page component
  // directly, with no match of its own, and a plain visit carries no params.
  const search = Route.useSearch({ shouldThrow: false }) ?? {};
  const [openKey, setOpenKey] = useState<string | null>(search.session ?? null);
  const [doorChoice, setDoorChoice] = useState<{ key: string; door: SessionDoor } | null>(
    search.door !== undefined && search.session !== undefined
      ? { key: search.session, door: search.door }
      : null,
  );
  // the day's recorded door choices — seeded lazily on the first press, so a
  // visit without a press never touches the store
  const doorLedger = useRef<{ date: string; keys: Set<string> } | null>(null);

  /**
   * A door opens the guided log in place (pages.md decision 2: the session is a
   * region of this route, not its own page). The press records the door it
   * offered, and the form it opens prefills to that door's own scope. Door 01
   * and door 02 open the same session — the difference is how much of it a
   * person does.
   *
   * The event is recorded once per (session, door, local day): a double click or
   * a re-press still opens and prefills the log, but adds no second
   * door_chosen. See lib/doorLedger.
   */
  const startSession = (door: TodayDoor): void => {
    const chosen = sessionDoorFor(door.kind);
    const date = active.data?.today ?? localToday();
    const key = doorKeyOf(door.sessionKey, door.kind, chosen);
    const ledger = doorLedger.current?.date === date ? doorLedger.current : null;
    const recorded = ledger ?? { date, keys: readDoorKeys(date) };
    doorLedger.current = recorded;
    if (!recorded.keys.has(key)) {
      recorded.keys.add(key);
      rememberDoorKey(date, key);
      doorRecord.mutate({ device: 'web', at: Date.now(), kind: 'door_chosen', door: chosen });
    }
    if (door.sessionKey !== null) {
      setOpenKey(door.sessionKey);
      setDoorChoice({ key: door.sessionKey, door: chosen });
    }
    document.getElementById('session')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  /** A card opened by hand has no door to prefill from. */
  const toggleSession = (key: string): void => {
    if (openKey === key) {
      setOpenKey(null);
      return;
    }
    setOpenKey(key);
    setDoorChoice(null);
  };

  const view = active.data;
  const sessions = view?.sessions ?? [];
  const handleLogged = (
    date: string,
    completedSets: number,
    wasLogged: boolean,
    wasDone: boolean,
  ): void => {
    // the day's planned sets come from the active view, never inferred from
    // another day or device
    const planned = sessions
      .filter((session) => (session.log?.date ?? session.date) === date)
      .reduce(
        (total, session) =>
          total + session.exercises.reduce((sets, exercise) => sets + exercise.sets, 0),
        0,
      );
    const now = Date.now();
    const firstSet = !wasLogged && !firstSetDays.current.has(date);
    if (!firstSetDays.current.has(date)) firstSetDays.current.add(date);
    const seconds = firstSet ? Math.round((now - openedAt.current) / 1000) : null;
    engagement.mutate({
      device: 'web',
      at: now,
      kind: 'set_logged',
      ...(seconds !== null ? { secondsToFirstSet: Math.min(86_400, Math.max(0, seconds)) } : {}),
      ...(planned > 0 ? { setsPlanned: planned } : {}),
      setsCompleted: completedSets,
      variantSuggested: false,
    });
    if (planned > 0 && completedSets >= planned && !wasDone && !finishedDays.current.has(date)) {
      finishedDays.current.add(date);
      engagement.mutate({
        device: 'web',
        at: now,
        kind: 'session_finished',
        setsPlanned: planned,
        setsCompleted: completedSets,
        variantSuggested: false,
      });
    }
  };

  // plan rows that name a rung show its published label beside the prescription
  const ladderLabelById = new Map((ladder.data?.steps ?? []).map((step) => [step.id, step.label]));

  return (
    <div className="hw">
      <div className="hw-page stack">
        {/* Today: the doors first, then the week, the if–then rows and band work. */}
        <TodayPanel onStart={startSession} />

        {/* the guided log — the session region of /workouts (pages.md decision 2) */}
        <section className="stack" id="session" aria-labelledby="session-region-title">
          <div className="panel__head">
            <h2 className="panel__title" id="session-region-title">
              This week’s sessions
            </h2>
            <p className="panel__note">the guided log — every set saves as it is typed</p>
          </div>

          {view?.plan != null && (
            <p className="hint">{prescriptionText(view.plan.rationale, display)}</p>
          )}

          {/* the current week's sessions */}
          <div className="mt-4 space-y-3">
            {active.isLoading && <p className="text-sm text-ink-soft">loading…</p>}
            {view !== undefined && view.plan === null && (
              <div className="rounded-ui border border-line bg-card p-6 text-center text-sm text-ink-soft">
                No active workout plan — Coach pushes the next block after the Sunday review
                (push_workout_plan over MCP).
              </div>
            )}
            {view !== undefined && view.plan !== null && sessions.length === 0 && (
              <div className="rounded-ui border border-line bg-card p-6 text-center text-sm text-ink-soft">
                {view.completion.weekIndex === null
                  ? `This block runs ${view.plan.weeks.length} weeks from ${fmtDate(view.plan.startDate)} — no sessions are due yet.`
                  : 'No sessions scheduled this week.'}
              </div>
            )}
            {view?.plan != null &&
              sessions.map((s) => {
                const key = `${s.weekIndex}:${s.sessionIndex}`;
                return (
                  <SessionCard
                    key={key}
                    session={s}
                    planId={view.plan?.id ?? 0}
                    open={openKey === key}
                    door={doorChoice?.key === key ? doorChoice.door : null}
                    onToggle={() => toggleSession(key)}
                    onLogged={handleLogged}
                    display={display}
                    ladderLabelById={ladderLabelById}
                  />
                );
              })}
          </div>
        </section>

        {/* the band ladder: the published rungs, where the owner is, the next step */}
        <BandLadderSection data={ladder.data} loading={ladder.isLoading} />

        {/* the receipts — the History region of /workouts (pages.md decision 1) */}
        <HistoryRegion />

        <h2 className="mt-6 font-display text-base font-semibold">
          Effort — felt, estimate, device
        </h2>
        <EffortComparison rows={compare.data ?? []} />

        <ExerciseLibrarySection />
        <EngagementDebugPanel />
      </div>
    </div>
  );
}

/** 0.5 → "1/2", 12.5 → "12 1/2" — lengths only, never a force. */
function inchesLabel(value: number): string {
  const whole = Math.floor(value);
  const half = Math.round((value - whole) * 2);
  if (half === 0) return `${whole}`;
  return whole === 0 ? '1/2' : `${whole} 1/2`;
}

/**
 * The band ladder (P19): the owner's usable rungs with the manufacturer's
 * published ratings, the rung the newest logged band set sits on, the next
 * step, and the spacer/rope sub-step facts. lbf is the vendor's rating — it
 * is never presented as this app's measured force estimate.
 *
 * A region of the page in the same shape as History: an intro line, then one
 * panel holding the next step, where the owner is, and every rung he owns.
 * The rung list is a list on purpose — 31 rows read better stacked than
 * tabulated, and each row states the published pair for both grips.
 */
function BandLadderSection({
  data,
  loading,
}: {
  data: BandLadderView | undefined;
  loading: boolean;
}): React.ReactElement {
  return (
    <section className="stack" id="band-ladder" aria-labelledby="band-ladder-title">
      <div className="intro">
        <div>
          <p className="intro__eyebrow">Workouts · progression</p>
          <h2 id="band-ladder-title">Band ladder</h2>
          <p className="intro__sub">
            the manufacturer&apos;s published ratings, lbf — your measured band specs stay the
            estimate basis, and a doubler is exactly two copies
          </p>
        </div>
        {data !== undefined && (
          <div className="intro__aside">
            <b className="num">{data.steps.length} rungs</b>
            {data.current !== null ? `current ${data.current.label}` : 'no band set logged yet'}
            <br />
            {data.excludedRungs} rungs need bands you do not own
          </div>
        )}
      </div>

      <section className="panel" aria-labelledby="band-ladder-panel-title">
        <div className="panel__head">
          <h3 className="panel__title" id="band-ladder-panel-title">
            {data?.next != null ? `Next step: ${data.next.label}` : 'Every rung you own'}
          </h3>
          <p className="panel__note">published lbf · single and doubled</p>
        </div>
        <div className="panel__body stack">
          {loading && <p className="hint">loading…</p>}
          {!loading && data === undefined && (
            <p className="hint">the ladder is unavailable right now</p>
          )}
          {!loading && data !== undefined && data.steps.length === 0 && (
            <p className="hint">
              no band rows recognised — label your bands Orange, Yellow, White, Light Green or Heavy
              Green in the equipment list and the ladder appears
              {data.unmatchedBands.length > 0 && (
                <>
                  {' '}
                  · unmatched: {data.unmatchedBands.join(', ')} — rename them to a published colour
                </>
              )}
            </p>
          )}
          {!loading && data !== undefined && data.steps.length > 0 && (
            <>
              {data.next !== null && (
                <p className="hint">
                  next step:{' '}
                  <b>
                    {data.next.label} — {data.next.lbfSingled[0]}–{data.next.lbfSingled[1]} lbf
                    single · {data.next.lbfDoubled[0]}–{data.next.lbfDoubled[1]} doubled
                  </b>
                </p>
              )}
              <p className="hint">
                {data.current !== null ? (
                  <>
                    current: <b>{data.current.label}</b> · {data.current.lbfSingled[0]}–
                    {data.current.lbfSingled[1]} lbf single
                  </>
                ) : (
                  <>no band set logged yet — the ladder starts at {data.steps[0]?.label}</>
                )}
              </p>
              <ul aria-label="band ladder" className="band-ladder">
                {data.steps.map((step) => (
                  <li
                    key={step.id}
                    className={step.current ? 'band-ladder__row is-current' : 'band-ladder__row'}
                  >
                    <span>
                      {step.label}
                      {step.current && <span className="band-ladder__mark">current</span>}
                    </span>
                    <span className="num">
                      {step.lbfSingled[0]}–{step.lbfSingled[1]} lbf single · {step.lbfDoubled[0]}–
                      {step.lbfDoubled[1]} doubled
                    </span>
                  </li>
                ))}
              </ul>
              <p className="hint">
                {data.subSteps.spacersPerSet} spacers per set · each{' '}
                {inchesLabel(data.subSteps.spacerShortensLoopIn)} in shorter loop (
                {data.subSteps.spacerEffect}) · ropes{' '}
                {data.subSteps.ropeLengthsIn.map(inchesLabel).join(' / ')} in (
                {data.subSteps.ropeEffect}) · {data.excludedRungs} rungs need unowned bands
              </p>
            </>
          )}
        </div>
      </section>
    </section>
  );
}

/**
 * Local engagement debug panel (instrumentation only, no redesign): the
 * 8-week rollup and the newest events. Read-only — the doors above are the
 * surface that records a door choice.
 */
function EngagementDebugPanel(): React.ReactElement {
  const rollup = trpc.engagement.rollup.useQuery({ weeks: 8 });
  const recent = trpc.engagement.recent.useQuery({ limit: 20 });
  const weeks = rollup.data?.weeks ?? [];

  return (
    <details className="mt-6 rounded-ui border border-line bg-card p-3 text-xs">
      <summary className="cursor-pointer font-medium text-ink-soft">
        engagement (local debug) — instrumentation only, nothing leaves this machine
      </summary>

      <p className="mt-2 text-[0.65rem] text-ink-soft">
        read-only — the doors above record the choice · weeks start Monday · starts count days with
        a logged set · ratio is the day&apos;s recorded sets completed over planned · abandonment is
        one set with no finish that day
      </p>

      <table className="mt-2 w-full text-right tabular-nums">
        <thead className="text-[0.6rem] text-ink-soft">
          <tr>
            <th className="text-left font-normal">week</th>
            <th className="font-normal">opens</th>
            <th className="font-normal">doors</th>
            <th className="font-normal">starts</th>
            <th className="font-normal">median s</th>
            <th className="font-normal">ratio</th>
            <th className="font-normal">abandoned</th>
            <th className="font-normal">events</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.weekStart}>
              <td className="text-left">{week.weekStart}</td>
              <td>{week.appOpens}</td>
              <td>
                {week.doorCounts.one_set}/{week.doorCounts.planned}/
                {week.doorCounts.plan_plus_finisher}
              </td>
              <td>{week.sessionStarts}</td>
              <td>{week.medianSecondsToFirstSet ?? '—'}</td>
              <td>{week.completionRatio === null ? '—' : week.completionRatio.toFixed(4)}</td>
              <td>{week.abandonedAfterSetOne}</td>
              <td>{week.events}</td>
            </tr>
          ))}
          {weeks.length === 0 && (
            <tr>
              <td colSpan={8} className="py-2 text-center text-ink-soft">
                no events yet
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <ul className="mt-2 space-y-1">
        {(recent.data ?? []).map((event) => (
          <li key={event.id} className="text-[0.65rem] text-ink-soft">
            {event.kind}
            {event.door != null ? ` · ${event.door}` : ''}
            {event.secondsToFirstSet != null ? ` · ${event.secondsToFirstSet} s to first set` : ''}
            {event.setsPlanned != null ? ` · ${event.setsCompleted ?? 0}/${event.setsPlanned}` : ''}
            {` · ${event.device} · ${new Date(event.at).toLocaleString()}`}
          </li>
        ))}
        {(recent.data ?? []).length === 0 && (
          <li className="text-[0.65rem] text-ink-soft">no events recorded</li>
        )}
      </ul>
    </details>
  );
}

/**
 * The seeded exercise library (D4/D6): collapsible below Equipment, family
 * filter chips, and rows carrying the movement name, its per-movement setup
 * badge, the fine tags and the equipment tokens. "No setup" is the honest
 * label for a card that publishes none — never "bodyweight", which would
 * claim a fact the vendor does not state.
 */
function ExerciseLibrarySection(): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [family, setFamily] = useState<MuscleFamily | null>(null);
  const query = trpc.exercises.list.useQuery(family === null ? {} : { muscleGroup: family });
  const exercises = query.data ?? [];

  return (
    <section className="mt-6">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-baseline justify-between gap-2 text-left"
      >
        <h2 className="font-display text-base font-semibold">Exercise library</h2>
        <span className="text-[0.65rem] text-ink-soft">
          {exercises.length} movements · {open ? 'hide' : 'show'}
        </span>
      </button>
      {open && (
        <>
          <p className="mt-0.5 text-[0.65rem] text-ink-soft">
            the seeded library — setup is the card's own value, never derived
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              aria-pressed={family === null}
              onClick={() => setFamily(null)}
              className={
                family === null
                  ? 'rounded-ui bg-pulse px-2 py-0.5 text-[0.65rem] font-medium text-white'
                  : 'rounded-ui border border-line px-2 py-0.5 text-[0.65rem] text-ink-soft'
              }
            >
              all
            </button>
            {MUSCLE_FAMILIES.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={family === name}
                onClick={() => setFamily(name)}
                className={
                  family === name
                    ? 'rounded-ui bg-pulse px-2 py-0.5 text-[0.65rem] font-medium text-white'
                    : 'rounded-ui border border-line px-2 py-0.5 text-[0.65rem] text-ink-soft'
                }
              >
                {name}
              </button>
            ))}
          </div>
          <ul className="mt-2 space-y-1.5">
            {exercises.map((exercise) => (
              <li key={exercise.id} className="rounded-ui bg-ink-soft/10 p-2 text-xs">
                <Link
                  className="block"
                  to="/workouts/exercise/$exerciseId"
                  params={{ exerciseId: String(exercise.id) }}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">{exercise.name}</span>
                    <span className="shrink-0 rounded-ui bg-ink-soft/15 px-1.5 py-0.5 text-[0.55rem] font-semibold uppercase tracking-wide text-ink-soft">
                      {exercise.setup === 'doubled'
                        ? 'Doubled'
                        : exercise.setup === 'singled'
                          ? 'Singled'
                          : 'No setup'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[0.65rem] text-ink-soft">
                    {exercise.muscleGroups.join(' · ')}
                  </p>
                  {exercise.equipment.length > 0 && (
                    <p className="text-[0.6rem] text-ink-soft">{exercise.equipment.join(' · ')}</p>
                  )}
                </Link>
              </li>
            ))}
            {exercises.length === 0 && (
              <li className="rounded-ui bg-ink-soft/10 p-3 text-center text-xs text-ink-soft">
                no movements for that family
              </li>
            )}
          </ul>
        </>
      )}
    </section>
  );
}
