import { createFileRoute } from '@tanstack/react-router';

import { ExerciseDetail } from '../components/workouts/ExerciseDetail';
// the Helios grammar is owned by the surfaces that use it, not by __root
import '../helios-workouts.css';

export const Route = createFileRoute('/workouts_/exercise/$exerciseId')({
  component: ExerciseDetailPage,
});

/**
 * /workouts/exercise/$exerciseId — the how-to card (pages.md route table). The
 * id is the library row the logged sets carry; a legacy log with no id still
 * reads from History, it just has no card of its own.
 */
function ExerciseDetailPage(): React.ReactElement {
  const { exerciseId } = Route.useParams();
  const id = Number(exerciseId);
  return (
    <div className="hw">
      <div className="hw-page">
        <ExerciseDetail exerciseId={Number.isInteger(id) && id > 0 ? id : 0} />
      </div>
    </div>
  );
}
