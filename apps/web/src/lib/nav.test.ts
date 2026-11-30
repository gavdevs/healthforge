import { describe, expect, it } from 'vitest';

import { NAV_PAGES } from './nav';

describe('dashboard navigation', () => {
  it('exposes the six live pages in order (P2 adds Check-in, P3 adds Workouts)', () => {
    expect(NAV_PAGES.map((page) => `${page.to}:${page.label}`)).toEqual([
      '/diary:Diary',
      '/checkin:Check-in',
      '/workouts:Workouts',
      '/plans:Plans',
      '/progress:Progress',
      '/recipes:Recipes',
    ]);
  });
});
