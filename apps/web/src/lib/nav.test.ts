import { describe, expect, it } from 'vitest';

import { NAV_PAGES } from './nav';

describe('dashboard navigation', () => {
  it('exposes the five live pages in order (P2 adds the weekly check-in)', () => {
    expect(NAV_PAGES.map((page) => `${page.to}:${page.label}`)).toEqual([
      '/diary:Diary',
      '/checkin:Check-in',
      '/plans:Plans',
      '/progress:Progress',
      '/recipes:Recipes',
    ]);
  });
});
