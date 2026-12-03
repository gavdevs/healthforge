import type { MicroVector } from '@healthforge/shared/utils';

// The micronutrient day panel (FR-1): per-nutrient totals with units,
// aggregated from log-time snapshots. Honest by construction — label-tier
// entries only contribute what their labels carried (§2.6).

const CORE_KEYS = new Set(['kcal', 'proteinG', 'carbsG', 'fatG', 'fiberG', 'sugarG', 'sodiumMg']);

function fmtValue(value: number, unit: string): string {
  if (unit === 'µg' || unit === 'ug') return `${Math.round(value)} µg`;
  if (unit === 'mg') return `${Math.round(value)} mg`;
  if (unit === 'g') return `${Math.round(value * 10) / 10} g`;
  return `${Math.round(value * 10) / 10} ${unit}`;
}

export function MicroPanel({ micros }: { micros: MicroVector }): React.ReactElement {
  const entries = Object.entries(micros)
    .filter(([key]) => !CORE_KEYS.has(key))
    .sort((a, b) => b[1].value - a[1].value);

  return (
    <details className="rounded-ui border border-line bg-card px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium">
        Micronutrients — day totals
        <span className="ml-2 text-xs font-normal text-ink-soft">
          {entries.length} tracked{entries.length > 0 && ' · lab foods carry the depth'}
        </span>
      </summary>
      {entries.length === 0 ? (
        <p className="mt-3 text-xs text-ink-soft">
          Nothing yet — log a lab-provenance food (USDA generic) and its full vector lands here,
          scaled by grams.
        </p>
      ) : (
        <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
          {entries.map(([key, m]) => (
            <li
              key={key}
              className="flex items-baseline justify-between gap-2 border-b border-line/60 pb-1"
            >
              <span className="truncate text-xs text-ink-soft" title={m.name}>
                {m.name}
              </span>
              <span className="shrink-0 font-quant text-xs">{fmtValue(m.value, m.unit)}</span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
