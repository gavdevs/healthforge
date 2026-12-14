import { createFileRoute } from '@tanstack/react-router';

import { ExerciseScreen } from '../features/workouts/ExerciseScreen';

export const Route = createFileRoute('/workouts_/exercise/$exerciseId')({
  component: ExercisePage,
});

/**
 * /workouts/exercise/$exerciseId — the movement's own page
 * (`docs/plans/workouts-rebuild.md` §5 Exercise).
 *
 * The id is the library row the logged sets carry. A non-numeric or
 * non-positive id is not a movement, so it is passed through as `0` and the read
 * answers with nothing rather than pretending to a name.
 */
function ExercisePage(): React.ReactElement {
  const { exerciseId } = Route.useParams();
  const id = Number(exerciseId);
  return <ExerciseScreen exerciseId={Number.isInteger(id) && id > 0 ? id : 0} />;
}
