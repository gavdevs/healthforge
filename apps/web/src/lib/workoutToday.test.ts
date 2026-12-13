import type {
  ActiveWorkoutView,
  LastPerformanceView,
  WorkoutLogView,
  WorkoutSessionView,
} from '@healthforge/shared/schemas';
import { expect, it } from 'vitest';

import {
  bandTrend,
  buildDoors,
  commonSetupLabel,
  daysBetween,
  estimatedMinutes,
  hasFinisher,
  ifThenRows,
  lapseNotice,
  lastPerformanceLine,
  longDateLabel,
  planLine,
  todaysSession,
  totalSets,
  weekCells,
  weekStart,
} from './workoutToday';

const TODAY = '2026-12-11'; // Friday

function session(overrides: Partial<WorkoutSessionView> = {}): WorkoutSessionView {
  return {
    weekIndex: 1,
    sessionIndex: 0,
    date: TODAY,
    title: 'Upper A',
    exercises: [
      { name: 'Z Press', sets: 3, repTarget: '12' },
      { name: 'Band Row', sets: 3, repTarget: '12' },
    ],
    done: false,
    isToday: true,
    due: true,
    log: null,
    ...overrides,
  };
}

function view(overrides: Partial<ActiveWorkoutView> = {}): ActiveWorkoutView {
  return {
    plan: {
      id: 2,
      name: 'Base 02',
      status: 'active',
      startDate: '2026-12-07',
      weeks: [
        { label: 'week 1', sessions: [] },
        { label: 'week 2', sessions: [] },
      ],
      rationale: 'hold the block',
      pushedBy: 'coach',
      createdAt: 0,
      completedAt: null,
    },
    today: TODAY,
    completion: { weekIndex: 1, planned: 2, done: 0, pct: 0 },
    sessions: [session()],
    ...overrides,
  };
}

function log(overrides: Partial<WorkoutLogView> = {}): WorkoutLogView {
  return {
    id: 1,
    date: TODAY,
    planId: 2,
    weekIndex: 1,
    sessionIndex: 0,
    sessionTitle: 'Upper A',
    exercises: [
      {
        name: 'Z Press',
        sets: [
          {
            reps: 12,
            kg: 0,
            rir: 1,
            equipment: { romMm: 304.8, stack: [{ equipmentId: 1, doubled: false, spacers: 2 }] },
            meanForceN: 96,
            volumeJ: 351,
          },
          {
            reps: 11,
            kg: 0,
            rir: 2,
            equipment: { romMm: 304.8, stack: [{ equipmentId: 1, doubled: false, spacers: 2 }] },
            meanForceN: 96,
            volumeJ: 322,
          },
        ],
      },
    ],
    durationMin: 48,
    notes: null,
    createdAt: 0,
    ...overrides,
  };
}

it('finds today’s session and counts its sets', () => {
  const found = todaysSession(view(), TODAY);
  expect(found?.title).toBe('Upper A');
  expect(found).not.toBeNull();
  if (found !== null) expect(totalSets(found)).toBe(6);
  expect(todaysSession(view({ sessions: [] }), TODAY)).toBeNull();
});

it('door 01 is one set, is the only primary door, and comes first', () => {
  const doors = buildDoors({ session: session(), last: null, onRestDay: false });
  expect(doors[0]?.kind).toBe('one-set');
  expect(doors[0]?.title).toBe('One set');
  expect(doors[0]?.primary).toBe(true);
  expect(doors.filter((door) => door.primary)).toHaveLength(1);
  expect(doors[1]?.kind).toBe('session');
  expect(doors[1]?.note).toContain('Upper A · 2 exercises · 6 sets');
});

it('door 01 names the setup the movement was last performed with', () => {
  const last: LastPerformanceView = {
    date: '2026-12-02',
    logId: 4,
    setIndex: 0,
    reps: 12,
    rir: 1,
    rpe: null,
    equipmentSummary: 'White single, longways, bar, 2 spacers',
    kg: null,
  };
  const doors = buildDoors({ session: session(), last, onRestDay: false });
  expect(doors[0]?.note).toContain('Z Press · 12');
  expect(doors[0]?.note).toContain('White single, longways, bar, 2 spacers');
  expect(doors[0]?.note).toContain('2 Dec');
  expect(lastPerformanceLine(last)).toBe(
    '12 reps · White single, longways, bar, 2 spacers · RIR 1 on 2 Dec',
  );
});

it('a block that carries no finisher does not advertise a third door', () => {
  const doors = buildDoors({ session: session(), last: null, onRestDay: false });
  expect(doors.map((door) => door.kind)).toEqual(['one-set', 'session']);
  expect(hasFinisher(session())).toBe(false);
});

it('a plan-authored finisher adds door 03 last, with door 01 the only primary', () => {
  const withFinisher = session({
    exercises: [
      { name: 'Z Press', sets: 3, repTarget: '12' },
      { name: 'Band Row', sets: 3, repTarget: '12' },
      { name: 'Face Pull', sets: 2, repTarget: '20', role: 'finisher' },
    ],
  });
  const doors = buildDoors({ session: withFinisher, last: null, onRestDay: false });
  expect(doors.map((door) => door.n)).toEqual(['01', '02', '03']);
  expect(doors.map((door) => door.kind)).toEqual(['one-set', 'session', 'finisher']);
  expect(doors[0]?.primary).toBe(true);
  expect(doors.filter((door) => door.primary)).toHaveLength(1);
  // 02 is the main work; 03 adds the finisher's own minute estimate
  expect(doors[1]?.minutes).toBe(17); // 6 sets × 2.4 + 2 exercises × 1.5
  expect(doors[2]?.minutes).toBe(23); // the main estimate + 2 sets × 2.4 + 1 exercise × 1.5
  expect(totalSets(withFinisher)).toBe(8);
  expect(estimatedMinutes(withFinisher)).toBe(24);
  expect(hasFinisher(withFinisher)).toBe(true);
});

it('recognises a finisher by its name when the older plan carries no role', () => {
  expect(
    hasFinisher(session({ exercises: [{ name: 'Face Pull finisher', sets: 2, repTarget: '20' }] })),
  ).toBe(true);
  expect(
    buildDoors({
      session: session({
        exercises: [{ name: 'Face Pull finisher', sets: 2, repTarget: '20' }],
      }),
      last: null,
      onRestDay: false,
    }).map((door) => door.kind),
  ).toEqual(['one-set', 'session', 'finisher']);
});

it('a rest day offers one set and nothing else, with no plan attached', () => {
  const doors = buildDoors({ session: null, last: null, onRestDay: true });
  expect(doors).toHaveLength(1);
  expect(doors[0]?.kind).toBe('rest-set');
  expect(doors[0]?.note).toContain('no plan attached');
  expect(doors[0]?.primary).toBe(true);
});

it('no active block still offers a set that records on its own', () => {
  const doors = buildDoors({ session: null, last: null, onRestDay: false });
  expect(doors[0]?.title).toBe('One set, no plan');
  expect(doors[0]?.sessionKey).toBeNull();
});

it('states the lapse once, in days and one absolute date, and stays quiet inside three days', () => {
  const lapse = lapseNotice(
    [log({ date: '2026-12-02' }), log({ id: 2, date: '2026-12-01' })],
    TODAY,
  );
  expect(lapse?.days).toBe(9);
  expect(lapse?.label).toContain('Last trained 9 days ago');
  expect(lapse?.label).toContain('Wednesday 2 December');
  expect(lapse?.label).toContain('Start with one set');
  expect(lapseNotice([log({ date: '2026-12-09' })], TODAY)).toBeNull();
  expect(lapseNotice([], TODAY)).toBeNull();
  expect(daysBetween('2026-12-02', '2026-12-11')).toBe(9);
  expect(longDateLabel('2026-12-02')).toBe('Wednesday 2 December');
});

it('draws the week as the plan: a dash for a gap, never the word missed', () => {
  const cells = weekCells(
    view({
      sessions: [
        session({ date: '2026-12-07', title: 'Lower A', done: false, due: true, isToday: false }),
        session({ date: '2026-12-11', done: false }),
        session({
          date: '2026-12-12',
          sessionIndex: 1,
          title: 'Bands + ropes',
          isToday: false,
          due: false,
        }),
      ],
    }),
    TODAY,
  );
  expect(cells.map((cell) => cell.dayLabel)).toEqual([
    'Mon',
    'Tue',
    'Wed',
    'Thu',
    'Fri',
    'Sat',
    'Sun',
  ]);
  expect(weekStart(TODAY)).toBe('2026-12-07');
  expect(cells[0]?.state).toBe('gap');
  expect(cells[0]?.durationLabel).toBeNull();
  expect(cells[1]?.state).toBe('rest');
  expect(cells[4]?.state).toBe('today');
  expect(cells[5]?.state).toBe('ahead');
  expect(JSON.stringify(cells).toLowerCase()).not.toContain('missed');
});

it('prints the if–then rows as stored sentences, marking today’s row', () => {
  const rows = ifThenRows(
    view({
      sessions: [
        session({ date: '2026-12-11', title: 'Upper A' }),
        session({ date: '2026-12-07', sessionIndex: 1, title: 'Lower A', isToday: false }),
      ],
    }),
    TODAY,
  );
  expect(rows.map((row) => `${row.condition} → ${row.title}`)).toEqual([
    'if Monday → Lower A',
    'if Friday → Upper A',
  ]);
  expect(rows[1]?.isToday).toBe(true);
  expect(rows[0]?.isToday).toBe(false);
});

it('estimates durations from the sets a session actually carries', () => {
  // 6 sets × 2.4 + 2 exercises × 1.5 = 17.4 → 17
  expect(estimatedMinutes(session())).toBe(17);
});

it('names the plan week and today’s session for the page subtitle', () => {
  expect(planLine(view(), TODAY)).toBe('Base 02 · week 2 of 2 · Upper A');
  expect(planLine(view({ plan: null }), TODAY)).toBeNull();
});

it('summarises band work in joules only, newest last, and names the common setup', () => {
  const trend = bandTrend([
    log({
      id: 3,
      date: '2026-12-09',
      exercises: [
        {
          name: 'Z Press',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 304.8, stack: [{ equipmentId: 1, doubled: false, spacers: 2 }] },
              meanForceN: 96,
              volumeJ: 400,
            },
          ],
        },
      ],
    }),
    log({ id: 2, date: '2026-12-02' }),
    log({
      id: 1,
      date: '2026-11-27',
      exercises: [{ name: 'K Bar Press', sets: [{ reps: 8, kg: 25 }] }],
    }),
  ]);
  expect(trend.points.map((point) => point.date)).toEqual(['2026-12-02', '2026-12-09']);
  expect(trend.points[0]?.joules).toBe(673);
  expect(trend.totalJ).toBe(1_073);
  expect(trend.meanForceN).toBe(96);
  expect(commonSetupLabel([log()])).toBe('singled · 1 band · 2 spacers · 12 in');
});
