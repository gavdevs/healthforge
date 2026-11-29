import { createFileRoute } from '@tanstack/react-router';

import { trpc } from '../lib/trpc';

export const Route = createFileRoute('/diary')({
  component: DiaryPage,
});

function DiaryPage(): React.ReactElement {
  // P0 placeholder: proves the typed tRPC client wiring end-to-end. The real
  // diary (meal occasions, grams-first entries, live totals) lands in P1.
  const hello = trpc.hello.useQuery();

  return (
    <div className="px-5 py-8">
      <h1 className="font-display text-2xl font-semibold">Today</h1>
      <p className="mt-1 text-sm leading-relaxed text-ink-soft">
        The food diary lands here in P1 — meal occasions, grams-first entries, live kcal and macro
        totals against the day's targets.
      </p>
      <section
        aria-label="Server wiring"
        className="mt-6 rounded-xl border border-line bg-card p-4 text-sm"
      >
        {hello.isPending
          ? 'reaching the API…'
          : hello.isError
            ? 'API unreachable — is the api running on :3000?'
            : hello.data.message}
      </section>
    </div>
  );
}
