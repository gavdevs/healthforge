import { describe, expect, it } from 'vitest';

import { isWideShellRoute, NAV_PAGES, WIDE_SHELL_ROUTE_IDS } from './nav';

describe('dashboard navigation', () => {
  it('exposes the seven live pages in order (P6 adds Data)', () => {
    expect(NAV_PAGES.map((page) => `${page.to}:${page.label}`)).toEqual([
      '/diary:Diary',
      '/checkin:Check-in',
      '/workouts:Workouts',
      '/plans:Plans',
      '/progress:Progress',
      '/recipes:Recipes',
      '/data:Data',
    ]);
  });
});

describe('the wide (1440) shell', () => {
  it('widens exactly the four Helios workout surfaces', () => {
    expect(WIDE_SHELL_ROUTE_IDS).toEqual([
      '/workouts',
      '/workouts_/equipment',
      '/workouts_/exercise/$exerciseId',
      '/workouts_/history',
    ]);
    for (const id of WIDE_SHELL_ROUTE_IDS) {
      expect(isWideShellRoute(['/', id])).toBe(true);
    }
  });

  it('leaves every other page on the phone-first 2xl column', () => {
    for (const page of NAV_PAGES) {
      if (page.to === '/workouts') continue;
      expect(isWideShellRoute(['/', page.to])).toBe(false);
    }
  });

  it('does not widen a future sub-route by path prefix', () => {
    // a new leaf under /workouts is only wide when someone adds its id here —
    // the shape that shipped first widened on any `/workouts…` pathname
    expect(isWideShellRoute(['/workouts_/plan-editor'])).toBe(false);
    expect(isWideShellRoute(['/workouts_/exercise/$exerciseId/history'])).toBe(false);
  });
});
