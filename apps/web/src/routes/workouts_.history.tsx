import { createFileRoute } from '@tanstack/react-router';

import { HistoryScreen } from '../features/workouts/HistoryScreen';

export const Route = createFileRoute('/workouts_/history')({
  component: HistoryPage,
});

/**
 * /workouts/history — the receipts at their own address (`docs/plans/workouts-rebuild.md`
 * §5 History).
 *
 * The address is kept from the old surface because the nav and Coach hand it
 * out; what it draws is the rebuilt screen: filter chips, session rows, and the
 * receipt that opens in place. The page itself is the shell's job — `/workouts*`
 * renders inside `.tl-work` (routes/__root.tsx), so there is no wrapper here and
 * no second column.
 */
function HistoryPage(): React.ReactElement {
  return <HistoryScreen />;
}
