import { createFileRoute } from '@tanstack/react-router';

import { Placeholder } from '../components/Placeholder';

export const Route = createFileRoute('/plans')({
  component: PlansPage,
});

function PlansPage(): React.ReactElement {
  return (
    <Placeholder
      glyph="📋"
      title="Plans arrive in P2 & P3"
      hint="Coach pushes the weekly nutrition plan and the structured workout plan over MCP; they render here with rationale, adherence, and browsable history."
    />
  );
}
