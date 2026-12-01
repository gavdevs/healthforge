import type {
  FoodCard,
  LiveFood,
  MealType,
  PackBarcodeHit,
  Portion,
} from '@healthforge/shared/schemas';
import { BarcodeSchema } from '@healthforge/shared/schemas';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { barcodeScanSupport } from '../lib/barcodeScan';
import { rankLive } from '../lib/rankLive';
import { trpc } from '../lib/trpc';
import { BarcodeScanSheet } from './BarcodeScanSheet';
import { CustomFoodForm } from './CustomFoodForm';
import { CachedFoodRow, LiveFoodRow, PackFoodRow, SourceUnavailableNote } from './FoodRows';
import { QuantitySheet } from './QuantitySheet';
import { QuickAddForm } from './QuickAddForm';

type View =
  | { kind: 'search' }
  | { kind: 'quantity'; food: FoodCard; portionName?: string }
  | {
      kind: 'quickAdd';
      /** P14: a kcal-only pack answer prefills the quick entry */
      prefill?: { name: string; kcal: number };
    }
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
  const [scanning, setScanning] = useState(false);

  // P9: capability detection, not user-agent sniffing — Chromium answers true,
  // Safari/Firefox false, and the button simply does not exist there
  const scanSupport = useMemo(() => barcodeScanSupport(window), []);

  // debounce the live half only — local search runs on every keystroke
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  const trimmed = query.trim();
  // a typed barcode is resolved by the same procedure a scanned one is: the
  // scan button writes its result into this field, it does not call anything else
  const barcodeInput = useMemo(() => BarcodeSchema.safeParse(trimmed), [trimmed]);
  const barcode = barcodeInput.success ? barcodeInput.data : null;

  const local = trpc.foods.searchLocal.useQuery(
    { query: trimmed },
    { enabled: trimmed.length > 0 && barcode === null },
  );
  // cache-first with live merge after (spec §2.2) — except a barcode that
  // already resolves locally: the cached product IS the answer, so repeat
  // barcode searches make zero network calls
  const settled = trimmed === debounced;
  const liveEnabled =
    barcode === null && debounced.length >= 2 && !(settled && (local.data?.barcodeExact ?? false));
  const live = trpc.foods.searchLive.useQuery(
    { query: debounced },
    { enabled: liveEnabled, placeholderData: (prev) => prev },
  );
  // P9: one product, cache → Open Food Facts → FatSecret. The scanned code and
  // the typed code land on this exact query.
  // P14: "fetch full macros" continues past the kcal-only pack rung, and a new
  // code starts at the top of the chain again (the skip is tied to its code)
  const [skipPackFor, setSkipPackFor] = useState<string | null>(null);
  const skipPack = skipPackFor !== null && skipPackFor === barcode;
  const barcodeLookup = trpc.foods.lookupBarcode.useQuery(
    { barcode: barcode ?? '', ...(skipPack ? { skipPack: true } : {}) },
    { enabled: barcode !== null },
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
  // P14: bundled on-device rows join the same list at the USDA rank position
  // (a live USDA row of the same fdcId collapses into them).
  const bundledFoods = useMemo(() => local.data?.bundled ?? [], [local.data]);
  const rankedLive = useMemo(
    () => rankLive(liveSections, bundledFoods),
    [liveSections, bundledFoods],
  );

  /**
   * P9 — the single landing place for a barcode, scanned or typed. The scanner
   * does not call a lookup of its own: it writes the digits into the field, so
   * a scan and a manual keypad entry hit the same query (and the same cache).
   */
  const acceptScanned = useCallback((code: string): void => {
    setScanning(false);
    setQuery(code);
  }, []);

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
          {...(view.prefill !== undefined
            ? { initialName: view.prefill.name, initialKcal: view.prefill.kcal }
            : {})}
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
          {/* P9: present only where the browser can actually decode. No API →
              no button (the typed field is the fallback), never a dead control. */}
          {scanSupport.supported && (
            <button
              type="button"
              onClick={() => setScanning(true)}
              aria-label="Scan a barcode with the camera"
              className="shrink-0 rounded-xl border border-line bg-card px-3 py-2.5 text-sm text-ink-soft"
            >
              ▣ scan
            </button>
          )}
        </div>

        {scanning && (
          <BarcodeScanSheet onDetected={acceptScanned} onCancel={() => setScanning(false)} />
        )}
        {!scanSupport.supported && scanSupport.reason !== null && trimmed.length === 0 && (
          <p className="px-1 text-[0.7rem] text-ink-soft">{scanSupport.reason}</p>
        )}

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

        {barcode !== null ? (
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
              barcode {barcode}
            </h3>
            {barcodeLookup.isFetching && barcodeLookup.data === undefined && (
              <p className="px-1 text-sm text-ink-soft">
                looking it up in Open Food Facts and FatSecret…
              </p>
            )}
            {barcodeLookup.isError && (
              <p className="px-1 text-sm text-rose">{barcodeLookup.error.message}</p>
            )}
            {barcodeLookup.data?.via === 'pack' && barcodeLookup.data.pack !== null && (
              <PackView
                hit={barcodeLookup.data.pack}
                onQuickEntry={(hit) =>
                  setView({
                    kind: 'quickAdd',
                    prefill: { name: hit.name, kcal: hit.kcalPerServing },
                  })
                }
                onFetchMacros={() => setSkipPackFor(barcode)}
              />
            )}
            {barcodeLookup.data?.found === true && barcodeLookup.data.food !== null && (
              <>
                <CachedFoodRow
                  food={barcodeLookup.data.food}
                  onPick={(f) => setView({ kind: 'quantity', food: f })}
                  onToggleFavorite={(id, favorite) => setFavorite.mutate({ id, favorite })}
                  onPickPortion={(f, p: Portion) =>
                    setView({ kind: 'quantity', food: f, portionName: p.name })
                  }
                />
                <p className="px-1 text-xs text-ink-soft">
                  {barcodeLookup.data.via === 'cache'
                    ? 'cached — instant, offline-safe'
                    : barcodeLookup.data.via === null || barcodeLookup.data.via === 'pack'
                      ? 'resolved'
                      : `found via ${SOURCE_TAGS[barcodeLookup.data.via]}`}{' '}
                  · one product for that code
                </p>
              </>
            )}
            {barcodeLookup.data !== undefined && !barcodeLookup.data.found && (
              <div className="flex flex-col gap-2 rounded-xl border border-dashed border-line bg-card px-3 py-2">
                <p className="text-sm text-ink-soft">{barcodeLookup.data.note}</p>
                {barcodeLookup.data.attempts
                  .filter((attempt) => !attempt.available)
                  .map((attempt) => (
                    <SourceUnavailableNote
                      key={attempt.source}
                      reason={attempt.reason ?? `${SOURCE_TAGS[attempt.source]} unavailable`}
                    />
                  ))}
                <button
                  type="button"
                  onClick={() => setView({ kind: 'customFood' })}
                  className="self-start rounded-full border border-line bg-paper px-3 py-1.5 text-xs text-pulse-deep"
                >
                  ✎ add it as a custom food
                </button>
              </div>
            )}
          </section>
        ) : trimmed.length === 0 ? (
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
                more foods{' '}
                {live.isFetching && <span className="normal-case">(asking the live sources…)</span>}
              </h3>
              <div className="flex flex-col gap-2">
                {bundledFoods.length > 0 && (
                  <p className="px-1 text-[0.7rem] text-ink-soft">
                    marked “bundled — on-device” answers offline from the USDA catalog; picked once
                    and cached from then on.
                  </p>
                )}
                {!liveEnabled && settled && (local.data?.barcodeExact ?? false) && (
                  <p className="px-1 text-sm text-ink-soft">
                    cached barcode match above — no network needed
                  </p>
                )}
                {(liveEnabled || bundledFoods.length > 0) &&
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

/** P14: the pack answer, with its two explicit exits. */
function PackView({
  hit,
  onQuickEntry,
  onFetchMacros,
}: {
  hit: PackBarcodeHit;
  onQuickEntry: (hit: PackBarcodeHit) => void;
  onFetchMacros: () => void;
}): React.ReactElement {
  return (
    <>
      <PackFoodRow hit={hit} onQuickEntry={() => onQuickEntry(hit)} onFetchMacros={onFetchMacros} />
      <p className="px-1 text-xs text-ink-soft">
        answered offline by the bundled USDA GTIN pack · one product for that code
      </p>
    </>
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
