import { createFileRoute } from '@tanstack/react-router';

import { EquipmentPanel } from '../components/workouts/EquipmentPanel';
// the Helios grammar is owned by the surfaces that use it, not by __root
import '../helios-workouts.css';

export const Route = createFileRoute('/workouts_/equipment')({
  component: EquipmentPage,
});

/**
 * /workouts/equipment — the equipment surface (pages.md route table). It is a
 * leaf of its own rather than a region of /workouts, and it is web only: the
 * phone has no equipment editor.
 */
function EquipmentPage(): React.ReactElement {
  return (
    <div className="hw">
      <div className="hw-page">
        <EquipmentPanel />
      </div>
    </div>
  );
}
