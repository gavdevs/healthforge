import { Link } from '@tanstack/react-router';

import { NAV_PAGES } from '../lib/nav';

/**
 * The app's one navigation chrome: wordmark, then the seven live pages, on a
 * single rule at the top of the viewport.
 *
 * It is rendered by the root layout (`routes/__root.tsx`), not by a page, so a
 * new route cannot forget it and cannot grow a second navigation bar — the shell
 * is the only place navigation is drawn. The styles are `.target-mast*` in
 * `target-line.css`, deliberately NOT scoped to `.target-line-shell`: the diary
 * redefines the palette below it (dark, forge-night) and every other route gets
 * the app's own tokens from `index.css`, while the `--mast-*` indirection keeps
 * one rule set reading the same on both. The bar's typography is declared there
 * too, so it is the same bar on a page that uses the app font and on the diary,
 * which does not.
 *
 * `activeOptions={{ exact: false }}` is the nested-link prefix match: the whole
 * `/workouts` family (`/workouts`, `/workouts/equipment`, `/workouts/history`,
 * `/workouts/exercise/$id`) keeps Workouts lit, and `/diary` stays exact enough
 * because no other page nests under it.
 */
export function AppMasthead(): React.ReactElement {
  return (
    <header className="target-mast">
      <a className="target-skip" href="#main">
        Skip to content
      </a>
      <div className="target-mast-inner">
        {/* The word disappears under 720px (the mark carries it) — the link keeps
            an explicit name so it is still "HealthForge" to a screen reader. */}
        <Link to="/diary" className="target-brand" aria-label="HealthForge">
          <svg
            className="target-brand-mark"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <rect width="24" height="24" />
            <path d="M5 7h14M5 12h10M5 17h7M15 5v14" />
          </svg>
          <span className="target-brand-word">HealthForge</span>
        </Link>
        <nav aria-label="Main" className="target-nav">
          <div className="target-nav-links">
            {NAV_PAGES.map((page) => (
              <Link
                key={page.to}
                to={page.to}
                activeOptions={{ exact: false }}
                className="target-nav-link"
                activeProps={{ className: 'target-nav-active' }}
              >
                {page.label}
              </Link>
            ))}
          </div>
        </nav>
      </div>
    </header>
  );
}
