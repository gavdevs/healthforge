import { createRootRoute, Link, Outlet, useRouterState } from '@tanstack/react-router';

import { isWideShellRoute, NAV_PAGES, type NavPath } from '../lib/nav';
import '../target-line.css';

export const Route = createRootRoute({
  component: RootLayout,
});

const ICONS: Record<NavPath, React.ReactNode> = {
  '/diary': (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="size-6"
      aria-hidden="true"
    >
      <rect x="4.5" y="3.5" width="15" height="17" rx="2.5" />
      <path d="M8 8.5h8M8 12.5h8M8 16.5h5" />
    </svg>
  ),
  '/recipes': (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="size-6"
      aria-hidden="true"
    >
      <path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19v17.5H7.5A2.5 2.5 0 0 0 5 22z" />
      <path d="M5 19.5A2.5 2.5 0 0 1 7.5 17H19M9 6.5h6" />
    </svg>
  ),
  '/checkin': (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="size-6"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2.5" />
    </svg>
  ),
  '/plans': (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="size-6"
      aria-hidden="true"
    >
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
    </svg>
  ),
  '/workouts': (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="size-6"
      aria-hidden="true"
    >
      <path d="M6.5 6.5v11M17.5 6.5v11M4 9v6M20 9v6M6.5 12h11" />
    </svg>
  ),
  '/progress': (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="size-6"
      aria-hidden="true"
    >
      <path d="M4 17.5l5-5 4 3 7-8" />
      <path d="M16.5 7.5H20v3.5" />
    </svg>
  ),
  '/data': (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="size-6"
      aria-hidden="true"
    >
      <ellipse cx="12" cy="5.5" rx="7.5" ry="2.5" />
      <path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13" />
      <path d="M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5" />
    </svg>
  ),
};

function RootLayout(): React.ReactElement {
  const dashboard = useRouterState({
    select: ({ matches }) => matches.some((match) => match.routeId === '/diary'),
  });
  // The Helios workout surfaces are full-bleed like the diary: the shell spans
  // the viewport and the page supplies its own gutter (.hw-page), so there is
  // no centring cap anywhere on the route. The diary keeps its own shell.
  // The match is an explicit route-id allowlist (lib/nav), not a path prefix, so
  // a future sub-route under /workouts does not inherit the wide shell by accident.
  const wideShell = useRouterState({
    select: ({ matches }) => isWideShellRoute(matches.map((match) => match.routeId)),
  });
  const navigation = (
    <nav
      aria-label="Main"
      className={
        dashboard
          ? 'target-nav'
          : 'fixed inset-x-0 bottom-0 border-t border-line bg-card pb-[env(safe-area-inset-bottom)]'
      }
    >
      <div
        className={
          dashboard ? 'target-nav-links' : wideShell ? 'hw-nav-row' : 'mx-auto flex max-w-2xl'
        }
      >
        {NAV_PAGES.map((page) => (
          <Link
            key={page.to}
            to={page.to}
            className={
              dashboard
                ? 'target-nav-link'
                : 'flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[0.7rem] font-medium text-ink-soft'
            }
            activeProps={{ className: dashboard ? 'target-nav-active' : 'text-pulse-deep' }}
          >
            {!dashboard && ICONS[page.to]}
            {page.label}
          </Link>
        ))}
      </div>
    </nav>
  );

  return (
    <div
      className={
        dashboard
          ? 'target-line-shell'
          : wideShell
            ? 'flex min-h-dvh w-full flex-col'
            : 'mx-auto flex min-h-dvh max-w-2xl flex-col'
      }
    >
      {dashboard && (
        <header className="target-mast">
          <div className="target-mast-inner">
            <Link to="/diary" className="target-brand">
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                <rect width="24" height="24" fill="var(--tl-field)" />
                <path
                  d="M5 7h14M5 12h10M5 17h7M15 5v14"
                  stroke="var(--tl-logged)"
                  strokeWidth="1.5"
                />
              </svg>
              HealthForge
            </Link>
            {navigation}
          </div>
        </header>
      )}
      <main className={dashboard ? undefined : 'flex-1 pb-24'}>
        <Outlet />
      </main>
      {!dashboard && navigation}
    </div>
  );
}
