import type { NutritionPlanView, UnitsDisplay } from '@healthforge/shared/schemas';
import { type AdherenceRow, formatRateKgPerWeek } from '@healthforge/shared/utils';
import { createFileRoute } from '@tanstack/react-router';

import { trpc } from '../lib/trpc';
import { useUnitsDisplay } from '../lib/units';

// Nutrition plan lifecycle (FR-8): the active plan Coach pushed, its week's
// planned-vs-actual overlay, and browsable history. Pushes arrive over MCP
// (pushedBy 'coach'); this page reads and closes out.

function fmtDate(key: string): string {
  return key.slice(5).replace('-', '/');
}

function AdherenceTable({ rows }: { rows: AdherenceRow[] }): React.ReactElement {
  return (
    <table className="mt-2 w-full text-xs">
      <thead>
        <tr className="text-left text-ink-soft">
          <th className="py-1 font-medium">day</th>
          <th className="py-1 text-right font-medium">planned</th>
          <th className="py-1 text-right font-medium">actual</th>
          <th className="py-1 text-right font-medium">Δ</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.date} className="border-t border-line/60">
            <td className="py-1.5">
              {fmtDate(row.date)}
              {row.timeOff && <span className="ml-1 text-[0.6rem] text-pulse-deep">· off</span>}
            </td>
            <td className="py-1.5 text-right tabular-nums">
              {row.planned !== null ? Math.round(row.planned.kcal) : '—'}
            </td>
            <td className="py-1.5 text-right tabular-nums">
              {row.actual !== null ? Math.round(row.actual.kcal) : '—'}
            </td>
            <td className="py-1.5 text-right tabular-nums">
              {row.kcalDelta !== null ? (
                <span className={row.kcalDelta > 0 ? 'text-amber-600' : 'text-emerald-600'}>
                  {row.kcalDelta > 0 ? '+' : ''}
                  {Math.round(row.kcalDelta)}
                </span>
              ) : (
                '—'
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PlanCard({
  plan,
  adherence,
  display,
}: {
  plan: NutritionPlanView;
  adherence: AdherenceRow[];
  display: UnitsDisplay;
}): React.ReactElement {
  const t = plan.targets;
  return (
    <div className="rounded-ui border border-line bg-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-display font-semibold">{plan.name ?? `Plan ${plan.id}`}</h2>
        <span
          className={`rounded-ui px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wide ${
            plan.status === 'active'
              ? 'bg-emerald-100 text-emerald-800'
              : 'bg-ink-soft/15 text-ink-soft'
          }`}
        >
          {plan.status}
        </span>
      </div>
      <p className="mt-1 text-xs text-ink-soft">
        from {plan.weekStart} · pushed by {plan.pushedBy} · goal{' '}
        {plan.rateGoalKgPerWeek === null
          ? '—'
          : formatRateKgPerWeek(plan.rateGoalKgPerWeek, display)}
        {plan.proteinFloorG !== null && ` · protein floor ${Math.round(plan.proteinFloorG)} g`}
      </p>
      {plan.status === 'completed' && (
        // the audit trail (0019): why this plan stopped being the target line
        <p className="mt-1 text-xs text-ink-soft">
          {plan.completedAt === null
            ? 'completed before the reason was recorded'
            : `completed ${new Date(plan.completedAt).toLocaleDateString()}${
                plan.completedReason === null
                  ? ' (reason not recorded)'
                  : ` · ${plan.completedReason}`
              }`}
        </p>
      )}

      <div className="mt-3 grid grid-cols-4 gap-2 text-center">
        <div className="rounded-ui bg-ink-soft/10 p-2">
          <div className="text-base font-semibold tabular-nums">{Math.round(t.kcal)}</div>
          <div className="text-[0.6rem] text-ink-soft">kcal</div>
        </div>
        <div className="rounded-ui bg-ink-soft/10 p-2">
          <div className="text-base font-semibold tabular-nums">{Math.round(t.proteinG)}</div>
          <div className="text-[0.6rem] text-ink-soft">protein g</div>
        </div>
        <div className="rounded-ui bg-ink-soft/10 p-2">
          <div className="text-base font-semibold tabular-nums">{Math.round(t.carbsG)}</div>
          <div className="text-[0.6rem] text-ink-soft">carbs g</div>
        </div>
        <div className="rounded-ui bg-ink-soft/10 p-2">
          <div className="text-base font-semibold tabular-nums">{Math.round(t.fatG)}</div>
          <div className="text-[0.6rem] text-ink-soft">fat g</div>
        </div>
      </div>

      <p className="mt-3 rounded-ui bg-ink-soft/10 p-2.5 text-xs leading-relaxed text-ink-soft">
        “{plan.rationale}”
      </p>

      <details className="mt-3">
        <summary className="cursor-pointer text-xs font-medium text-pulse-deep">
          plan-week adherence (planned vs actual)
        </summary>
        <AdherenceTable rows={adherence} />
      </details>
    </div>
  );
}

export const Route = createFileRoute('/plans')({
  component: PlansPage,
});

function PlansPage(): React.ReactElement {
  const utils = trpc.useUtils();
  const display = useUnitsDisplay();
  const active = trpc.plans.active.useQuery();
  const history = trpc.plans.list.useQuery({ limit: 20 });
  const complete = trpc.plans.complete.useMutation({
    onSuccess: () => {
      void utils.plans.active.invalidate();
      void utils.plans.list.invalidate();
    },
  });

  const plan = active.data?.plan ?? null;
  const past = (history.data?.plans ?? []).filter((p) => p.status !== 'active');

  return (
    <div className="page-frame">
      <h1 className="font-display text-xl font-semibold">Nutrition plans</h1>
      <p className="page-measure mt-1 text-xs text-ink-soft">
        Coach pushes the week over MCP; exactly one plan is active and the diary measures against
        it. History keeps every push.
      </p>

      {active.isLoading && <p className="mt-6 text-sm text-ink-soft">loading…</p>}

      {!active.isLoading && (
        <div className="page-split">
          <div className="page-main">
            {plan === null ? (
              <div className="rounded-ui border border-dashed border-line bg-card p-6 text-center">
                <p className="text-sm font-medium">No active plan</p>
                <p className="page-measure mt-1 text-xs text-ink-soft">
                  Ask Coach in chat: “read my weekly summary and propose next week.” The push lands
                  here the moment Coach confirms it with you.
                </p>
              </div>
            ) : (
              <>
                <PlanCard plan={plan} adherence={active.data?.adherence ?? []} display={display} />
                <button
                  type="button"
                  onClick={() => complete.mutate({})}
                  disabled={complete.isPending}
                  className="w-full rounded-ui border border-line bg-card py-3 text-sm font-medium text-ink-soft disabled:opacity-50"
                >
                  {complete.isPending ? 'completing…' : 'Complete this plan week'}
                </button>
              </>
            )}
          </div>

          <aside className="page-rail" aria-label="plan history">
            <h2 className="font-display text-base font-semibold">History</h2>
            {past.length === 0 && plan === null && (
              <p className="text-xs text-ink-soft">previous plans appear here, preserved.</p>
            )}
            {history.data?.plans.map(
              (p) =>
                p.status === 'completed' && (
                  <PlanCard key={p.id} plan={p} adherence={p.adherence} display={display} />
                ),
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
