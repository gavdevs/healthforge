import { describe, expect, it } from 'vitest';

import { NAV_PAGES, SHELL_ROUTES, shellFor } from './nav';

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

describe('the app shell', () => {
  it('is two prefixes: the diary, which draws its own column, and the workout family', () => {
    expect(SHELL_ROUTES).toEqual([
      { prefix: '/diary', container: 'self' },
      { prefix: '/workouts', container: 'appliance' },
    ]);
  });

  it('hands the diary its own column and the whole workout family the appliance container', () => {
    expect(shellFor(['/', '/diary'])).toBe('self');
    expect(shellFor(['/', '/workouts'])).toBe('appliance');
    // the four surfaces that exist today, on the pathless `workouts_` parent
    expect(shellFor(['/', '/workouts_/equipment'])).toBe('appliance');
    expect(shellFor(['/', '/workouts_/history'])).toBe('appliance');
    expect(shellFor(['/', '/workouts_/exercise/$exerciseId'])).toBe('appliance');
  });

  it('covers the session and set routes the rebuild adds, without enumerating them', () => {
    // design.md D3: the session and the set are their own addresses. They are
    // `/workouts*`, so they are the appliance — this is the decision a prefix
    // records, and why the old id allowlist is gone.
    expect(shellFor(['/', '/workouts/session/$ref'])).toBe('appliance');
    expect(shellFor(['/', '/workouts/session/$ref/set/$position'])).toBe('appliance');
    expect(shellFor(['/', '/workouts_/plan-editor'])).toBe('appliance');
  });

  it('gives every other page its own full-width frame — never a capped column', () => {
    // The shell has no narrow container at all (owner decision, 2026-12-14): a
    // route that is neither the diary nor the workout family brings
    // `.page-frame` itself, and the shell only draws the masthead around it.
    for (const page of NAV_PAGES) {
      if (page.to === '/workouts') continue;
      expect(shellFor(['/', page.to]), page.to).toBe(page.to === '/diary' ? 'self' : 'frame');
    }
    expect(shellFor(['/', '/'])).toBe('frame');
  });

  it('matches on a segment boundary, not on a string prefix', () => {
    // a sibling whose name merely starts with a shell route's is not that shell
    expect(shellFor(['/', '/workoutsomething'])).toBe('frame');
    expect(shellFor(['/', '/diaryx'])).toBe('frame');
    expect(shellFor(['/'])).toBe('frame');
    // and the decision is total: the layout has no `null` to fall back into
    expect(shellFor([])).toBe('frame');
  });
});
