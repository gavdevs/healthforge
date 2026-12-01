// How a failed source is explained to the owner. P11: a 429 is not a mystery
// outage — it is the free-key tier running dry, and the message says so. The
// message is the UI's whole explanation, so it has to be honest and actionable.

import type { ApiFoodDraft, SourceFailure } from './types';

export type UnavailableSource = ApiFoodDraft['source'];

const SOURCE_NAMES: Record<UnavailableSource, string> = {
  usda: 'USDA FDC',
  off: 'Open Food Facts',
  fatsecret: 'FatSecret',
};

/** True when the failure is an upstream rate limit (HTTP 429 or its error code). */
export function isRateLimit(failure: SourceFailure): boolean {
  if (failure.status === 429) return true;
  return (failure.code ?? '').toUpperCase().includes('RATE_LIMIT');
}

/**
 * The tier lesson, per source. Only USDA ships a public demo key; FatSecret's
 * free Basic tier is 5,000 calls/day, and OFF has no key at all.
 */
export function rateLimitMessage(source: UnavailableSource): string {
  if (source === 'usda') {
    return (
      'USDA rate limit reached — the free DEMO_KEY allows 30 requests/hour (50/day); ' +
      'a data.gov key allows 1,000/hour.'
    );
  }
  if (source === 'fatsecret') {
    return 'FatSecret rate limit reached — the free Basic tier allows 5,000 calls/day; try again later.';
  }
  return 'Open Food Facts is rate limiting this instance — try again in a minute.';
}

/** One human-readable line for a source that could not answer. */
export function describeUnavailable(source: UnavailableSource, failure: SourceFailure): string {
  if (isRateLimit(failure)) {
    const detail = failure.reason.length > 0 ? ` (upstream: ${failure.reason})` : '';
    return `${rateLimitMessage(source)}${detail}`;
  }
  return `${SOURCE_NAMES[source]} is unavailable right now: ${failure.reason}`;
}
