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
 * Which container the root layout owes a route, and therefore what the shell
 * draws around the page.
 *
 * - **`frame`** — the page brings its own full-width frame (`.page-frame` in
 *   `index.css`) and the shell supplies only the masthead and the app's palette.
 *   This is the default for every route not listed in `SHELL_ROUTES`, so a page
 *   cannot be handed a capped column by falling off a list: there is no capped
 *   branch left in the layout to fall into.
 * - **`self`** — the diary: its own frame (`.target-dashboard`) *and* its own
 *   forced palette (`.target-line-shell`).
 * - **`appliance`** — the workout family: the shell supplies the container
 *   itself (`.tl-work`), so those pages carry no gutter of their own.
 */
export type ShellContainer = 'frame' | 'self' | 'appliance';

/**
 * The routes that render inside the diary's shell — the palette, the masthead
 * and (for the workout family) a container of the shell's own.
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
 * a workout route. Everything not listed here gets the `frame` container, which
 * is full width and owned by the page.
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
 * The container owed to the deepest shell route among the matched ids, or
 * `frame` — the page's own full-width frame — when no shell route matches.
 *
 * Never `null`: the root layout has no narrow container to fall back to
 * (owner decision, 2026-12-14 — the `max-w-2xl` phone column is gone).
 */
export function shellFor(routeIds: readonly string[]): ShellContainer {
  let found: ShellContainer = 'frame';
  for (const { prefix, container } of SHELL_ROUTES) {
    if (routeIds.some((id) => underPrefix(id, prefix))) found = container;
  }
  return found;
}
