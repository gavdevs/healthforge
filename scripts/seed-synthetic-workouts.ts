// Seed the hand-checked synthetic workout history into a HealthForge
// database for live dashboard verification (card AC3/AC4): a three-week
// block (4 sessions/week, Push/Pull/Legs/Arms+shoulders) with weeks 1–2 fully
// logged and week 3 half-logged, at loads chosen so the volume table and the
// Epley e1RM series are hand-derivable.
//
//   pnpm --dir apps/api exec tsx ../../scripts/seed-synthetic-workouts.ts [db-path]
//
// Hand-checked expectations (per fine-tag volume applies the stored share — 1
// for every fine tag, 1/3 per delt head; e1RM = kg × (1 + reps/30)):
//
//   session tonnage   Push 2400/2500/2600 (bench 4×10@60/62.5/65 + ohp 3×8@40=960 + lat 3×15@8=360)
//                     Pull 5980/6055/6130 (dl 3×5@140/145/150 + row 4×10@70=2800 + curl 3×12@30=1080)
//                     Legs 10800/10900    (squat 4×10@90/92.5 + rdl 3×12@80=2880 + press 3×12@120=4320)
//                     Arms 4080          (pull-up 3×8@0=0 + curl 1080 + hip thrust 3×10@100=3000)
//   delt fine tags    front/side/rear-delts 3820 each (family shoulders 11460)
//   fine tags         triceps 10380 · biceps 13800 · chest 7500 · back 20685
//                     quads 15940 · hamstrings 18285 · glutes 34225 · core 7300
//   volume by family  legs 68450 · arms 24180 · back 20685 · shoulders 11460
//                     chest 7500 · core 7300
//   rep-max series    bench 80.0 → 83.3 → 86.7 (best 86.7)
//                     deadlift 163.3 → 169.2 → 175.0 (best 175.0)
//                     squat 120.0 → 123.3 (best 123.3) · ohp 50.7 flat · row 93.3 flat
//                     curl 42.0 flat · rdl 112.0 · leg press 168.0 · hip thrust 133.3
//                     pull-up: bodyweight — no e1RM, 8 reps per session
//   completion        week-3 sessions due at/before today: 4 planned, 2 logged
//                     (Push + Pull done; Legs + Arms open) → the % prints below
//
// Re-runs are deterministic: workout rows are cleared first. Point it at a
// scratch database, not real data.

import { createDb, type Db, migrateDb } from '../apps/api/src/db/client';
import { workoutLogs, workoutPlans } from '../apps/api/src/db/schema';
import { logWorkoutSession, pushWorkoutPlan } from '../apps/api/src/features/workouts/service';
import { addDays, todayKey } from '../packages/shared/src/utils/index';

const dbPath = process.argv[2] ?? './data/verify-scratch.db';
const db: Db = createDb(dbPath);
migrateDb(db, new URL('../apps/api/src/db/migrations', import.meta.url).pathname);

const today = todayKey();
// the Monday of the current week, then two weeks further back: a 3-week
// block whose week 3 is the week containing today
const mondayThisWeek = addDays(today, -((new Date(today).getUTCDay() + 6) % 7));
const startDate = addDays(mondayThisWeek, -14);

// deterministic re-runs: clear the workout tables first
await db.delete(workoutLogs);
await db.delete(workoutPlans);
console.log(`seeding synthetic workout history (block starts ${startDate}) into ${dbPath}`);

const byWeek = (weekIndex: number, dayOffset: number): string =>
  addDays(startDate, weekIndex * 7 + dayOffset);

// headline lifts progress by week; the rest stay flat. The ?? fallbacks are
// cosmetic only — every week index used (0–2) exists in each array.
const benchKg = [60, 62.5, 65];
const deadliftKg = [140, 145, 150];
const squatKg = [90, 92.5, 95];
const at = (loads: number[], week: number): number => loads[week] ?? loads[loads.length - 1] ?? 0;

const SESSIONS = [
  {
    title: 'Push day',
    dayOffset: 0,
    plan: [
      {
        name: 'Barbell Bench Press',
        exerciseId: 1,
        sets: 4,
        repTarget: '8-10',
        rpeTarget: 8,
        notes: 'add 2.5 kg when all sets hit 10',
      },
      { name: 'Overhead Press', exerciseId: 4, sets: 3, repTarget: '8-10', rpeTarget: 8 },
      { name: 'Dumbbell Lateral Raise', exerciseId: 11, sets: 3, repTarget: '12-15' },
    ],
    log: (w: number) => [
      { name: 'Barbell Bench Press', exerciseId: 1, sets: repSets(4, 10, at(benchKg, w), 8) },
      { name: 'Overhead Press', exerciseId: 4, sets: repSets(3, 8, 40, 8) },
      { name: 'Dumbbell Lateral Raise', exerciseId: 11, sets: repSets(3, 15, 8, null) },
    ],
  },
  {
    title: 'Pull day',
    dayOffset: 2,
    plan: [
      {
        name: 'Conventional Deadlift',
        exerciseId: 3,
        sets: 3,
        repTarget: '5',
        rpeTarget: 7,
        notes: 'reset each rep',
      },
      { name: 'Barbell Row', exerciseId: 5, sets: 4, repTarget: '8-10', rpeTarget: 8 },
      { name: 'Barbell Curl', exerciseId: 12, sets: 3, repTarget: '10-12' },
    ],
    log: (w: number) => [
      { name: 'Conventional Deadlift', exerciseId: 3, sets: repSets(3, 5, at(deadliftKg, w), 7) },
      { name: 'Barbell Row', exerciseId: 5, sets: repSets(4, 10, 70, 8) },
      { name: 'Barbell Curl', exerciseId: 12, sets: repSets(3, 12, 30, null) },
    ],
  },
  {
    title: 'Leg day',
    dayOffset: 4,
    plan: [
      {
        name: 'Barbell Back Squat',
        exerciseId: 2,
        sets: 4,
        repTarget: '8-10',
        rpeTarget: 8,
        notes: 'depth first, then load',
      },
      { name: 'Romanian Deadlift', exerciseId: 6, sets: 3, repTarget: '10-12' },
      { name: 'Leg Press', exerciseId: 10, sets: 3, repTarget: '10-12' },
    ],
    log: (w: number) => [
      { name: 'Barbell Back Squat', exerciseId: 2, sets: repSets(4, 10, at(squatKg, w), 8) },
      { name: 'Romanian Deadlift', exerciseId: 6, sets: repSets(3, 12, 80, null) },
      { name: 'Leg Press', exerciseId: 10, sets: repSets(3, 12, 120, null) },
    ],
  },
  {
    title: 'Arms + shoulders day',
    dayOffset: 5,
    plan: [
      {
        name: 'Pull-Up',
        exerciseId: 7,
        sets: 3,
        repTarget: '8-10',
        notes: 'add weight when 3×10 is clean',
      },
      { name: 'Barbell Curl', exerciseId: 12, sets: 3, repTarget: '10-12' },
      { name: 'Hip Thrust', exerciseId: 13, sets: 3, repTarget: '10' },
    ],
    log: () => [
      { name: 'Pull-Up', exerciseId: 7, sets: repSets(3, 8, 0, 9) },
      { name: 'Barbell Curl', exerciseId: 12, sets: repSets(3, 12, 30, null) },
      { name: 'Hip Thrust', exerciseId: 13, sets: repSets(3, 10, 100, null) },
    ],
  },
];

function repSets(count: number, reps: number, kg: number, rpe: number | null) {
  return Array.from({ length: count }, () => ({ reps, kg, rpe }));
}

// push the 3-week block (idempotent on re-run: tables were cleared)
const { plan, archived } = pushWorkoutPlan(
  db,
  {
    name: 'P3 verify block',
    startDate,
    weeks: [
      {
        label: 'Week 1 — find the loads',
        sessions: SESSIONS.map((s) => ({
          title: s.title,
          dayOffset: s.dayOffset,
          exercises: s.plan,
        })),
      },
      {
        label: 'Week 2 — progress the big lifts',
        sessions: SESSIONS.map((s) => ({
          title: s.title,
          dayOffset: s.dayOffset,
          exercises: s.plan,
        })),
      },
      {
        label: 'Week 3 — hold the loads',
        sessions: SESSIONS.map((s) => ({
          title: s.title,
          dayOffset: s.dayOffset,
          exercises: s.plan,
        })),
      },
    ],
    rationale:
      'Synthetic 3-week accumulation for P3 history verification — weeks 1–2 fully logged, week 3 half-logged.',
  },
  'coach',
);
console.log(
  `plan ${plan.id} "${plan.name}" active (${archived === null ? 'first push' : `archived #${archived.id}`})`,
);

// weeks 1–2 fully logged; week 3: Push + Pull only (Legs + Arms stay open)
const LOGGED = new Map<string, boolean>();
for (const w of [0, 1]) {
  for (const [sessionIndex, s] of SESSIONS.entries()) {
    logWorkoutSession(db, {
      date: byWeek(w, s.dayOffset),
      planId: plan.id,
      weekIndex: w,
      sessionIndex,
      sessionTitle: s.title,
      exercises: s.log(w),
      durationMin: 55,
      notes: null,
    });
    LOGGED.set(`${w}:${sessionIndex}`, true);
  }
}
for (const [sessionIndex, s] of SESSIONS.entries()) {
  if (s.dayOffset > 2) continue; // week 3: only Push (0) + Pull (2) get logged
  logWorkoutSession(db, {
    date: byWeek(2, s.dayOffset),
    planId: plan.id,
    weekIndex: 2,
    sessionIndex,
    sessionTitle: s.title,
    exercises: s.log(2),
    durationMin: 50,
    notes: null,
  });
  LOGGED.set(`2:${sessionIndex}`, true);
}

const rows = db.$client.prepare('SELECT COUNT(*) AS c FROM workout_logs').get() as { c: number };
console.log(`logged ${rows.c} sessions`);

// the completion hand-check: week 3 is the current week — due sessions are
// those dated at/before today, done = those logged
const due = SESSIONS.filter((s) => byWeek(2, s.dayOffset) <= today);
const done = due.filter((_, i) => LOGGED.get(`2:${i}`) === true);
const pct = due.length === 0 ? null : Math.round((100 * done.length) / due.length);
console.log('expected on the Workouts page + weekly summary (workouts block):');
console.log(`  completion: ${done.length} of ${due.length} due this week → ${pct}%`);
console.log('expected volume bars by family (trailing 90 days):');
for (const [family, kg] of [
  ['legs', 68450],
  ['arms', 24180],
  ['back', 20685],
  ['shoulders', 11460],
  ['chest', 7500],
  ['core', 7300],
] as const) {
  console.log(`  ${family.padEnd(10)} ${String(kg).padStart(6)} kg`);
}
console.log('  delt fine tags: front/side/rear-delts 3820 kg each (shoulders 11460 total)');
console.log('expected rep-max series (Epley e1RM per session date):');
for (const [exercise, series, best] of [
  ['Barbell Bench Press', '80.0 → 83.3 → 86.7', '86.7'],
  ['Conventional Deadlift', '163.3 → 169.2 → 175.0', '175.0'],
  ['Barbell Back Squat', '120.0 → 123.3 (week 3 legs unlogged)', '123.3'],
  ['Overhead Press', '50.7 flat', '50.7'],
  ['Barbell Row', '93.3 flat', '93.3'],
  ['Barbell Curl', '42.0 flat (6 sessions)', '42.0'],
  ['Romanian Deadlift', '112.0 ×2', '112.0'],
  ['Leg Press', '168.0 ×2', '168.0'],
  ['Hip Thrust', '133.3 ×2', '133.3'],
  ['Dumbbell Lateral Raise', '12.0 ×3', '12.0'],
  ['Pull-Up', 'bodyweight — no e1RM, 8 reps/session', '—'],
] as const) {
  console.log(`  ${exercise.padEnd(22)} ${series}  (best ${best})`);
}
process.exit(0);
