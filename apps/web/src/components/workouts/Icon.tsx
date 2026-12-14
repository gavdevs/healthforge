/**
 * The workout surface's icon set — closed, twelve glyphs, one component.
 *
 * Appendix B of `docs/plans/workouts-rebuild.md`: 20×20 at a 24 viewBox,
 * `stroke-width` 1.8, `currentColor`, `aria-hidden`. That is the masthead's own
 * weight, which is the point — the old `/workouts` route had 1 893 lines and zero
 * icons while the nav bar above it had seven, so the work surface looked like a
 * different product.
 *
 * Rules this file keeps:
 *
 * - **A new icon is a new row in the table and a review, not an inline path.** The
 *   `switch` is exhaustive: adding a name to `ICON_NAMES` without drawing it is a
 *   type error, and drawing a path outside the set is not possible.
 * - **The icon is never the only channel.** Every row carries its label, so every
 *   glyph is `aria-hidden` and decorative; the accessible name comes from the
 *   row, not from here (§4.3).
 * - **No fill, no colour choice.** Ink is inherited, so a row's own state (saved,
 *   failed, current) colours the icon with the row.
 */

/** The closed set of Appendix B, in the order the plan lists them. */
export const ICON_NAMES = [
  'set-one',
  'session',
  'finisher',
  'exercise',
  'band',
  'plate',
  'rope',
  'timer',
  'check',
  'alert',
  'chevron',
  'gear',
] as const;

export type IconName = (typeof ICON_NAMES)[number];

/** The one size in the token table (§4.2). */
export const ICON_PX = 20;
export const ICON_STROKE = 1.8;

interface IconProps {
  readonly name: IconName;
  /** Layout only — spacing and colour come from the row. */
  readonly className?: string;
}

/**
 * One glyph on a 24-unit grid. Paths are drawn at 1.8 with round joins so the
 * set reads as one hand at 20 px, which is where these are always used.
 */
function glyph(name: IconName): React.ReactElement {
  switch (name) {
    // ── the three doors ──────────────────────────────────────────────────────
    case 'set-one':
      // one ringed point: the smallest action, and the only filled door
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
        </>
      );
    case 'session':
      // a stack of set rows, the column narrowing as it goes
      return <path d="M4 6h16M4 12h13M4 18h9" />;
    case 'finisher':
      // the plus the plan draws: the session and something added to it
      return <path d="M12 4.5v15M4.5 12h15" />;

    // ── movements and load ───────────────────────────────────────────────────
    case 'exercise':
      // a bar with collars
      return <path d="M4 9.5v5M7.5 7v10M16.5 7v10M20 9.5v5M7.5 12h9" />;
    case 'band':
      // the stretch itself, not a coil
      return <path d="M3 12c3.2-6.5 6.6-6.5 9 0s5.8 6.5 9 0" />;
    case 'plate':
      // a disc with its hole
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="2.2" />
        </>
      );
    case 'rope':
      // two strands with a grip
      return <path d="M7 20c5 0 4.5-9 9-9M16 11V4M13 4h6" />;

    // ── state and chrome ─────────────────────────────────────────────────────
    case 'timer':
      return (
        <>
          <circle cx="12" cy="13.5" r="7.5" />
          <path d="M12 13.5V9.5M12 13.5l3 2M9.5 3h5" />
        </>
      );
    case 'check':
      return <path d="M4.5 12.5l5 5L19.5 6.5" />;
    case 'alert':
      return (
        <>
          <path d="M12 3.5L21 19.5H3z" />
          <path d="M12 9.5v4M12 16.5h.01" />
        </>
      );
    case 'chevron':
      return <path d="M9.5 5l7 7-7 7" />;
    case 'gear':
      return (
        <>
          <circle cx="12" cy="12" r="3.4" />
          <path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9L18 18M18 6l-2.1 2.1M8.1 15.9L6 18" />
        </>
      );
  }
}

export function Icon({ name, className }: IconProps): React.ReactElement {
  return (
    <svg
      className={className === undefined ? 'tl-icon' : `tl-icon ${className}`}
      width={ICON_PX}
      height={ICON_PX}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {glyph(name)}
    </svg>
  );
}
