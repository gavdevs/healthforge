import { createFileRoute, Outlet } from '@tanstack/react-router';

export const Route = createFileRoute('/workouts_/session/$ref')({
  component: SessionLayout,
});

/**
 * The session address's outer route — and nothing else.
 *
 * Why it exists at all: the set screen lives *under* the session's URL
 * (`/workouts/session/$ref/set/$position`), so TanStack makes this a parent
 * route. A parent renders its own body around its child's, and these two screens
 * must never share a body — the plan's whole IA is one question per screen (§5),
 * and a session body wrapped around a set form would answer two. So this route
 * draws the child and nothing more: the session screen is the index child
 * (`workouts_.session.$ref.index.tsx`), the set screen is the `/set/$position`
 * child, and neither is nested inside the other's content.
 */
function SessionLayout(): React.ReactElement {
  return <Outlet />;
}
