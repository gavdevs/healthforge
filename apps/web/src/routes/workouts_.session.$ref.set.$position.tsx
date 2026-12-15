import { createFileRoute } from '@tanstack/react-router';

import { SetScreen } from '../features/workouts/SetScreen';

export const Route = createFileRoute('/workouts_/session/$ref/set/$position')({
  component: SetRoute,
});

/**
 * /workouts/session/$ref/set/$position — one set (§5.3).
 *
 * `$position` is the set's one-number address in the session: its place in
 * reading order across every exercise (see `features/workouts/sessionAddress.ts`).
 * The plan's own resume row counts sets the same way ("set 3 of 18"), and one
 * segment is what a route can round-trip — the two coordinates the tables key on
 * are resolved from it against the session read, so a stale or made-up position
 * finds no row and the screen says so instead of inventing one.
 */
function SetRoute(): React.ReactElement {
  const { ref, position } = Route.useParams();
  return <SetScreen sessionRef={ref} position={Number(position)} />;
}
