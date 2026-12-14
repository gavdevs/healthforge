// The three read screens' shared states (`docs/plans/workouts-rebuild.md` §6).
//
// §6 is the part that usually gets skipped, so it is four components here and a
// rule each:
//
// - **no spinner anywhere** — a loading screen is skeleton rows at the final row
//   height, so the page does not change shape when the read lands;
// - **an error is a row that names its retry**, never a toast and never a silent
//   empty list;
// - **a missing value is an em dash**, which is the callers' job, not this
//   file's;
// - **a stale read states its age**, in secondary type, and the page keeps its
//   shape around it.
//
// Nothing here renders a page-level statement: §9.2 allows one per screen and
// the screen owns it.

import { staleRead } from './copy';

/** Skeleton rows at the final height — the loading state of every list. */
export function SkeletonRows({ count }: { readonly count: number }): React.ReactElement {
  // the keys are placeholders too: the count is fixed, so the positions are
  // the identity, and a skeleton never re-orders
  const placeholders = Array.from({ length: count }, (_, index) => `skeleton-${index}`);
  return (
    <div aria-busy="true" data-testid="skeleton">
      {placeholders.map((placeholder) => (
        <div key={placeholder} className="tl-skeleton" />
      ))}
    </div>
  );
}

/**
 * A failed read, as the row §6 asks for: the line is the label and the whole row
 * is the retry, so the retry cannot be missed and cannot be a separate control
 * that drifts away from its message.
 */
export function ErrorRow({
  text,
  onRetry,
}: {
  readonly text: string;
  readonly onRetry: () => void;
}): React.ReactElement {
  return (
    <div role="alert">
      <button type="button" className="tl-row" onClick={onRetry}>
        <span className="tl-label">{text}</span>
      </button>
    </div>
  );
}

/** The page's head: its h1 and, under it, at most one line of facts. */
export function PageHead({
  title,
  aside,
}: {
  readonly title: string;
  readonly aside?: string | undefined;
}): React.ReactElement {
  return (
    <header className="tl-page-head">
      <h1 className="tl-t-h1">{title}</h1>
      {aside === undefined ? null : <p className="tl-t13">{aside}</p>}
    </header>
  );
}

/** A section heading — 24 px, the second level of the scale (§4.2). */
export function SectionHeading({
  id,
  children,
}: {
  readonly id: string;
  readonly children: string;
}): React.ReactElement {
  return (
    <h2 className="tl-heading" id={id}>
      {children}
    </h2>
  );
}

/**
 * How old the read in hand is, as the age the status line prints: whole hours
 * once it is an hour old, otherwise minutes. Null means "fresh enough not to
 * mention" — a line that always says something is a line nobody reads.
 */
export function staleAge(dataUpdatedAt: number, now: number = Date.now()): string | null {
  if (!Number.isFinite(dataUpdatedAt) || dataUpdatedAt <= 0) return null;
  const minutes = Math.floor((now - dataUpdatedAt) / 60_000);
  if (minutes < 60) return null;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/**
 * The status line a screen prints when its last successful read is old and the
 * current one failed (§6: `read is 3 h old`). Undefined when there is nothing to
 * say, so the caller can render it unconditionally.
 */
export function staleLine(
  isError: boolean,
  dataUpdatedAt: number,
  now: number = Date.now(),
): string | undefined {
  if (!isError) return undefined;
  const age = staleAge(dataUpdatedAt, now);
  return age === null ? undefined : staleRead(age);
}
