import type { UnitsDisplay } from '@healthforge/shared/schemas';

// Readouts that can render before settings load use the server's default.
// The value is a settings row (survives restarts) and defaults to `us`
// — so a fresh install reads in pounds and ounces. Only body-weight entry
// takes the selected display unit; the other measurement inputs stay canonical.
import { trpc } from './trpc';

export function useUnitsDisplay(): UnitsDisplay {
  const { data } = trpc.settings.getUnitsDisplay.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  return data ?? 'us';
}
