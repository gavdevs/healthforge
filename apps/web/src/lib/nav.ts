// The masthead's navigation — one entry per live page, in reading order. The
// masthead is drawn once by the root layout (components/AppMasthead.tsx) on
// every route, so this list is the only place the bar's links are declared.
// P2 adds the weekly Check-in (the review surface), P3 the Workouts guided log;
// P6 adds Data (export/import — NFR-4's owner surface).
export const NAV_PAGES = [
  { to: '/diary', label: 'Diary' },
  { to: '/checkin', label: 'Check-in' },
  { to: '/workouts', label: 'Workouts' },
  { to: '/plans', label: 'Plans' },
  { to: '/progress', label: 'Progress' },
  { to: '/recipes', label: 'Recipes' },
  { to: '/data', label: 'Data' },
] as const;

/**
 * Which container a shell route draws, and therefore what the root layout owes
 * it. `self` pages bring their own capped column; `appliance` pages get the
 * shell's `.tl-work` container (target-line.css tokens + tl-work.css).
 */
export type ShellContainer = 'self' | 'appliance';

/**
 * The routes that render inside the diary's shell — the palette, the masthead
 * and the diary's own container numbers.
 *
 * This is a **prefix list**, not a set of route ids, and that is a decision
 * rather than a shortcut: the owner's brief is that the whole workout family
 * ("/workouts*") is the front page's design at the front page's width
 * (`docs/plans/workouts-rebuild.md` §4.1, `openspec/changes/rebuild-workouts`
 * design.md D4). The session and set screens this rebuild adds are not yet on
 * disk and do not need to be enumerated to be wide — they are `/workouts*`.
 *
 * A prefix is matched on a segment boundary (`/workouts`, `/workouts/…`,
 * `/workouts_/…`), never on a bare string prefix, so `/workoutsomething` is not
 * a workout route. Everything not listed here keeps the phone-first column.
 *
 * Route ids are TanStack's, so a nested leaf under the pathless `workouts_`
 * parent reads `/workouts_/equipment` and the session routes the rebuild adds
 * read `/workouts/session/$ref`.
 */
export const SHELL_ROUTES = [
  { prefix: '/diary', container: 'self' },
  { prefix: '/workouts', container: 'appliance' },
] as const;

/** Whether `id` sits at or under `prefix`, on a segment boundary. */
function underPrefix(id: string, prefix: string): boolean {
  return id === prefix || id.startsWith(`${prefix}/`) || id.startsWith(`${prefix}_/`);
}

/**
 * The container owed to the deepest shell route among the matched ids, or `null`
 * when the route is not a shell route at all.
 */
export function shellFor(routeIds: readonly string[]): ShellContainer | null {
  let found: ShellContainer | null = null;
  for (const { prefix, container } of SHELL_ROUTES) {
    if (routeIds.some((id) => underPrefix(id, prefix))) found = container;
  }
  return found;
}
