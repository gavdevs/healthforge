import { createFileRoute } from '@tanstack/react-router';

import { Placeholder } from '../components/Placeholder';

export const Route = createFileRoute('/progress')({
  component: ProgressPage,
});

function ProgressPage(): React.ReactElement {
  return (
    <Placeholder
      glyph="📈"
      title="Progress arrives in P1+"
      hint="The weight trend line (raw vs. trend), macro adherence charts, and workout volume views live here."
    />
  );
}
