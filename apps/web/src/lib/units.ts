import type { UnitsDisplay } from '@healthforge/shared/schemas';

// The one way a screen asks "what units do I render in?". The value is a
// settings row (survives restarts) and defaults to `us` — the owner's default
// — so a fresh install reads in pounds and ounces. Inputs never consult this:
// grams, ml, cm and kg stay the stored and typed truth.
import { trpc } from './trpc';

export function useUnitsDisplay(): UnitsDisplay {
  const { data } = trpc.settings.getUnitsDisplay.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  return data ?? 'us';
}
