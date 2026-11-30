import { describe, expect, it } from 'vitest';

import { NAV_PAGES } from './nav';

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
