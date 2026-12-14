import { createRootRoute, Outlet, useRouterState } from '@tanstack/react-router';

import { AppMasthead } from '../components/AppMasthead';
import { shellFor } from '../lib/nav';
import '../target-line.css';

export const Route = createRootRoute({
  component: RootLayout,
});

/**
 * The app shell: one masthead, one main, on every route.
 *
 * Navigation is drawn here and nowhere else (see `AppMasthead`), so every route
 * — the diary, the workout surfaces, the phone-first pages — gets the same
 * header and nothing has to remember to draw one.
 *
 * `lib/nav`'s `shellFor` decides which of three containers the page sits in, and
 * it is the only place that decision is made:
 *
 * - **`self`** (`/diary`): the page brings its own `.target-dashboard` column
 *   (`max-width: 1512px`, `padding-inline: clamp(16px, 4vw, 64px)`), so the shell
 *   only supplies the palette (`.target-line-shell`) and renders the outlet.
 * - **`appliance`** (`/workouts*`): the same palette and masthead, and the shell
 *   supplies the container itself — `.tl-work`, the diary's own numbers from
 *   `tl-work.css`. Pages under this shell therefore carry no gutter of their own;
 *   the width is decided once, here, which is what makes 1 309.8 px at 1440 and
 *   358 px at 390 a property of the shell rather than of every page.
 * - **no shell**: the phone-first `max-w-2xl` column.
 *
 * The header is in normal flow, so `<main>` starts below it by construction —
 * there is no offset to keep in sync and no fixed bar for content to sit under.
 */
export function RootLayout(): React.ReactElement {
  const shell = useRouterState({
    select: ({ matches }) => shellFor(matches.map((match) => match.routeId)),
  });

  return (
    <div className={shell === null ? 'flex min-h-dvh w-full flex-col' : 'target-line-shell'}>
      <AppMasthead />
      {/* `tabIndex={-1}` is the skip link's landing: the fragment moves focus to
          <main> itself, so the next Tab continues inside the page and not at the
          top of the header again. */}
      <main id="main" tabIndex={-1} className={shell === null ? 'flex-1' : undefined}>
        {shell === null ? (
          <div className="mx-auto w-full max-w-2xl">
            <Outlet />
          </div>
        ) : shell === 'self' ? (
          <Outlet />
        ) : (
          <div className="tl-work">
            <Outlet />
          </div>
        )}
      </main>
    </div>
  );
}
