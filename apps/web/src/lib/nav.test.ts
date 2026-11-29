import { describe, expect, it } from 'vitest';

import { NAV_PAGES } from './nav';

describe('dashboard navigation', () => {
  it('exposes exactly the four P0 placeholder pages in order', () => {
    expect(NAV_PAGES.map((page) => `${page.to}:${page.label}`)).toEqual([
      '/diary:Diary',
      '/recipes:Recipes',
      '/plans:Plans',
      '/progress:Progress',
    ]);
  });
});
