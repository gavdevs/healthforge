import type { FoodCard, LiveFood, MealType, Portion } from '@healthforge/shared/schemas';
import { useEffect, useMemo, useState } from 'react';
import { rankLive } from '../lib/rankLive';
import { trpc } from '../lib/trpc';
import { CustomFoodForm } from './CustomFoodForm';
import { CachedFoodRow, LiveFoodRow, SourceUnavailableNote } from './FoodRows';
import { QuantitySheet } from './QuantitySheet';
import { QuickAddForm } from './QuickAddForm';

type View =
  | { kind: 'search' }
  | { kind: 'quantity'; food: FoodCard; portionName?: string }
  | { kind: 'quickAdd' }
  | { kind: 'customFood'; editing?: FoodCard };

const DEBOUNCE_MS = 350;

// The add-food sheet (FR-2): cache-first — local FTS results render
// immediately, live USDA/OFF/FatSecret results merge in after the debounce,
// and a barcode typed into the same field routes to the product chain.

const SOURCE_TAGS: Record<'usda' | 'off' | 'fatsecret', string> = {
  usda: 'USDA FDC',
  off: 'Open Food Facts',
  fatsecret: 'FatSecret',
};
export function FoodSearchSheet({
  date,
  mealType,
  onDone,
}: {
  date: string;
  mealType: MealType;
  onDone: () => void;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [view, setView] = useState<View>({ kind: 'search' });
  const [selectError, setSelectError] = useState<string | null>(null);
  const [alternatives, setAlternatives] = useState<FoodCard[]>([]);

  // debounce the live half only — local search runs on every keystroke
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  const trimmed = query.trim();
  const local = trpc.foods.searchLocal.useQuery(
    { query: trimmed },
    { enabled: trimmed.length > 0 },
  );
  // cache-first with live merge after (spec §2.2) — except a barcode that
  // already resolves locally: the cached product IS the answer, so repeat
  // barcode searches make zero network calls
  const settled = trimmed === debounced;
  const liveEnabled = debounced.length >= 2 && !(settled && (local.data?.barcodeExact ?? false));
  const live = trpc.foods.searchLive.useQuery(
    { query: debounced },
    { enabled: liveEnabled, placeholderData: (prev) => prev },
  );
  const recents = trpc.foods.recents.useQuery({ limit: 8 }, { enabled: trimmed.length === 0 });
  const favorites = trpc.foods.favorites.useQuery({ limit: 8 }, { enabled: trimmed.length === 0 });

  const setFavorite = trpc.foods.setFavorite.useMutation({
    onSuccess: () => {
      void utils.foods.searchLocal.invalidate();
      void utils.foods.favorites.invalidate();
      void utils.foods.recents.invalidate();
    },
  });
  const select = trpc.foods.select.useMutation();

  const pickLive = (food: LiveFood, portionName?: string): void => {
    setSelectError(null);
    setAlternatives([]);
    select.mutate(
      { source: food.source, sourceRef: food.sourceRef },
      {
        onSuccess: (card) =>
          setView({ kind: 'quantity', food: card, ...(portionName ? { portionName } : {}) }),
        onError: (err) => {
          setSelectError(err.message);
          // P11: the source could not answer. If the cache holds the same
          // name+brand from another source, offer it — explicitly, to tap.
          void utils.foods.cachedAlternatives
            .fetch({ name: food.name, brand: food.brand, excludeSource: food.source })
            .then((alts) => setAlternatives(alts))
            .catch(() => setAlternatives([]));
        },
      },
    );
  };

  const liveSections = useMemo(() => live.data ?? [], [live.data]);
  // P11: tier-ordered, source-badged, never deduped across sources. A failing
  // source's cached rows are included so a rate limit cannot empty the list.
  const rankedLive = useMemo(() => rankLive(liveSections), [liveSections]);

  const close = (): void => {
    // callers invalidate the day query on mutation success; this just closes
    onDone();
  };

  if (view.kind === 'quantity') {
    return (
      <SheetFrame title={`Add to ${mealType}`} onClose={close}>
        <QuantitySheet
          food={view.food}
          mealType={mealType}
          date={date}
          {...(view.portionName !== undefined ? { initialPortionName: view.portionName } : {})}
          onLogged={() => onDone()}
          onBack={() => setView({ kind: 'search' })}
        />
      </SheetFrame>
    );
  }

  if (view.kind === 'quickAdd') {
    return (
      <SheetFrame title={`Quick add — ${mealType}`} onClose={close}>
        <QuickAddForm
          date={date}
          mealType={mealType}
          onLogged={() => onDone()}
          onBack={() => setView({ kind: 'search' })}
        />
      </SheetFrame>
    );
  }

  if (view.kind === 'customFood') {
    return (
      <SheetFrame title={view.editing ? 'Edit custom food' : 'Custom food'} onClose={close}>
        {/* key forces a fresh mount per target so useState initializers
            always run against the food being edited */}
        <CustomFoodForm
          key={view.editing?.id ?? 'new'}
          date={date}
          mealType={mealType}
          editing={view.editing}
          onSaved={(food: FoodCard) => setView({ kind: 'quantity', food })}
          onBack={() => setView({ kind: 'search' })}
        />
      </SheetFrame>
    );
  }

  return (
    <SheetFrame title={`Add to ${mealType}`} onClose={close}>
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your foods, USDA, Open Food Facts — or a barcode"
            className="w-full rounded-xl border border-line bg-card px-3 py-2.5 text-sm focus:border-pulse focus:outline-none"
          />
        </div>

        <div className="flex gap-2 text-xs">
          <button
            type="button"
            onClick={() => setView({ kind: 'quickAdd' })}
            className="rounded-full border border-line bg-card px-3 py-1.5 text-ink-soft"
          >
            ⚡ quick add
          </button>
          <button
            type="button"
            onClick={() => setView({ kind: 'customFood' })}
            className="rounded-full border border-line bg-card px-3 py-1.5 text-ink-soft"
          >
            ✎ custom food
          </button>
        </div>

        {select.isPending && <p className="text-xs text-ink-soft">caching the selected food…</p>}
        {selectError && <p className="text-xs text-rose">{selectError}</p>}
        {alternatives.length > 0 && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-line bg-card px-3 py-2">
            <p className="text-xs text-ink-soft">
              cached from another source — tap one to use it instead (nothing is swapped for you)
            </p>
            {alternatives.map((alt) => (
              <button
                key={alt.id}
                type="button"
                onClick={() => {
                  setAlternatives([]);
                  setSelectError(null);
                  setView({ kind: 'quantity', food: alt });
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left active:bg-pulse/5"
              >
                <span className="shrink-0 rounded border border-line bg-paper px-1.5 py-px text-[0.6rem] font-semibold tracking-wide text-ink-soft uppercase">
                  {SOURCE_TAGS[alt.source as 'usda' | 'off' | 'fatsecret'] ??
                    (alt.source === 'user' ? 'Your food' : alt.source)}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs font-medium">{alt.name}</span>
                <span className="font-quant text-[0.65rem] text-ink-soft">
                  {Math.round(alt.per100g.kcal ?? 0)}
                  <span className="text-[0.55rem]"> kcal/100g</span>
                </span>
              </button>
            ))}
          </div>
        )}

        {trimmed.length === 0 ? (
          <div className="flex flex-col gap-3">
            {favorites.data && favorites.data.length > 0 && (
              <section>
                <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-ink-soft uppercase">
                  favorites
                </h3>
                <div className="flex flex-col gap-2">
                  {favorites.data.map((food) => (
                    <CachedFoodRow
                      key={food.id}
                      food={food}
                      onPick={(f) => setView({ kind: 'quantity', food: f })}
                      onToggleFavorite={(id, favorite) => setFavorite.mutate({ id, favorite })}
                      onEdit={(f) => setView({ kind: 'customFood', editing: f })}
                      onPickPortion={(f, p: Portion) =>
                        setView({ kind: 'quantity', food: f, portionName: p.name })
                      }
                    />
                  ))}
                </div>
              </section>
            )}
            {recents.data && recents.data.length > 0 && (
              <section>
                <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-ink-soft uppercase">
                  recent
                </h3>
                <div className="flex flex-col gap-2">
                  {recents.data.map((food) => (
                    <CachedFoodRow
                      key={food.id}
                      food={food}
                      onPick={(f) => setView({ kind: 'quantity', food: f })}
                      onToggleFavorite={(id, favorite) => setFavorite.mutate({ id, favorite })}
                      onEdit={(f) => setView({ kind: 'customFood', editing: f })}
                      onPickPortion={(f, p: Portion) =>
                        setView({ kind: 'quantity', food: f, portionName: p.name })
                      }
                    />
                  ))}
                </div>
              </section>
            )}
            {recents.isFetched &&
              (recents.data?.length ?? 0) === 0 &&
              (favorites.data?.length ?? 0) === 0 && (
                <p className="px-1 text-sm text-ink-soft">
                  Nothing cached yet — search above and pick a result once; it's instant from then
                  on.
                </p>
              )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <section>
              <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-ink-soft uppercase">
                your foods {local.isFetching && <span className="normal-case">(searching…)</span>}
              </h3>
              {local.data && local.data.results.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {local.data.results.map((food) => (
                    <CachedFoodRow
                      key={food.id}
                      food={food}
                      onPick={(f) => setView({ kind: 'quantity', food: f })}
                      onToggleFavorite={(id, favorite) => setFavorite.mutate({ id, favorite })}
                      onEdit={(f) => setView({ kind: 'customFood', editing: f })}
                      onPickPortion={(f, p: Portion) =>
                        setView({ kind: 'quantity', food: f, portionName: p.name })
                      }
                    />
                  ))}
                </div>
              ) : (
                !local.isFetching && <p className="px-1 text-sm text-ink-soft">nothing local yet</p>
              )}
              {local.data?.barcodeExact && (
                <p className="mt-1 px-1 text-xs text-ink-soft">
                  matched by barcode — instant, offline-safe
                </p>
              )}
            </section>

            <section>
              <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-ink-soft uppercase">
                live search{' '}
                {live.isFetching && <span className="normal-case">(asking the live sources…)</span>}
              </h3>
              <div className="flex flex-col gap-2">
                {!liveEnabled && settled && (local.data?.barcodeExact ?? false) && (
                  <p className="px-1 text-sm text-ink-soft">
                    cached barcode match above — no network needed
                  </p>
                )}
                {liveEnabled &&
                  rankedLive.map((r) => (
                    <LiveFoodRow
                      key={`${r.source}:${r.sourceRef}`}
                      food={r}
                      sourceTag={SOURCE_TAGS[r.source]}
                      onPick={pickLive}
                      onPickPortion={(f, p: Portion) => pickLive(f, p.name)}
                    />
                  ))}
                {liveEnabled &&
                  live.isFetched &&
                  rankedLive.length === 0 &&
                  debounced.length >= 2 && (
                    <p className="px-1 text-sm text-ink-soft">
                      no new live results — either it's all cached above or the sources have nothing
                    </p>
                  )}
                {liveEnabled &&
                  liveSections
                    .filter((s) => !s.available)
                    .map((s) => (
                      <SourceUnavailableNote
                        key={s.source}
                        reason={s.unavailableReason ?? `${s.source} unavailable`}
                      />
                    ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </SheetFrame>
  );
}

export function SheetFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
      />
      <div className="relative mx-auto max-h-[88dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border-t border-line bg-paper px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl">
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line" aria-hidden />
        {children}
      </div>
    </div>
  );
}
