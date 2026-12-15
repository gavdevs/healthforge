import { createFileRoute } from '@tanstack/react-router';

import { SessionScreen } from '../features/workouts/SessionScreen';

export const Route = createFileRoute('/workouts_/session/$ref/')({
  component: SessionRoute,
});

/**
 * /workouts/session/$ref — the live session (§5.2), as the index child of the
 * session address (see `workouts_.session.$ref.tsx` for why that split exists).
 *
 * Its own address, deliberately: a half-finished session has to be resumable by
 * reload, by the phone and by Coach, and an address is the only thing all three
 * can hold. `$ref` is the client-minted key the session was opened with (§8.4),
 * so this route never has to look a session up by date or by title.
 */
function SessionRoute(): React.ReactElement {
  const { ref } = Route.useParams();
  return <SessionScreen sessionRef={ref} />;
}
