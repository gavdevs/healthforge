import { createFileRoute } from '@tanstack/react-router';

import { EquipmentScreen } from '../features/workouts/EquipmentScreen';

export const Route = createFileRoute('/workouts_/equipment')({
  component: EquipmentPage,
});

/**
 * /workouts/equipment — what the owner owns
 * (`docs/plans/workouts-rebuild.md` §5 Equipment).
 *
 * A leaf of its own rather than a region of /workouts, and web only: the phone
 * has no equipment editor (§7). The shell supplies the width and the palette.
 */
function EquipmentPage(): React.ReactElement {
  return <EquipmentScreen />;
}
