import { createFileRoute } from '@tanstack/react-router';

import { HistoryRegion } from '../components/workouts/HistoryRegion';

export const Route = createFileRoute('/workouts_/history')({
  component: HistoryPage,
});

/**
 * /workouts/history — the receipts at their own address.
 *
 * History stays a region of /workouts (#history, pages.md decision 1); this leaf
 * renders the same region for the deep link the nav and Coach hand out, so
 * /workouts/history is a page instead of a dead address. It draws no new thing:
 * same component, same numbers, same columns kept apart.
 */
function HistoryPage(): React.ReactElement {
  return (
    <div className="hw">
      <div className="hw-page stack">
        <HistoryRegion />
      </div>
    </div>
  );
}
