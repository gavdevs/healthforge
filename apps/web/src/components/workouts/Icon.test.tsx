// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { ICON_NAMES, ICON_PX, ICON_STROKE, Icon } from './Icon';

/**
 * The icon set is closed (Appendix B) and geometrically fixed (§4.2): 20×20 at a
 * 24 viewBox, stroke 1.8, `currentColor`, `aria-hidden`. These assertions are the
 * cheap half of that rule — the expensive half is that the set has no inline path
 * anywhere else, which is why `Icon` is the only component that draws an `<svg>`
 * on the workout surface.
 */

afterEach(() => {
  cleanup();
});

function svgFor(name: (typeof ICON_NAMES)[number]): SVGSVGElement {
  const { container } = render(<Icon name={name} />);
  const svg = container.querySelector('svg');
  if (svg === null) throw new Error(`no svg for ${name}`);
  return svg;
}

it('is the twelve glyphs of the closed set, in the plan’s order', () => {
  expect([...ICON_NAMES]).toEqual([
    'set-one',
    'session',
    'finisher',
    'exercise',
    'band',
    'plate',
    'rope',
    'timer',
    'check',
    'alert',
    'chevron',
    'gear',
  ]);
});

it('draws every one of them at the nav’s own weight', () => {
  for (const name of ICON_NAMES) {
    const svg = svgFor(name);
    expect(svg.getAttribute('width'), name).toBe(String(ICON_PX));
    expect(svg.getAttribute('height'), name).toBe(String(ICON_PX));
    expect(svg.getAttribute('viewBox'), name).toBe('0 0 24 24');
    expect(svg.getAttribute('stroke-width'), name).toBe(String(ICON_STROKE));
    expect(svg.getAttribute('stroke'), name).toBe('currentColor');
    // ink is the row's, never the icon's: a saved or failed row colours both
    expect(svg.getAttribute('fill'), name).toBe('none');
    cleanup();
  }
});

it('is decorative — the row carries the accessible name, not the glyph', () => {
  for (const name of ICON_NAMES) {
    const svg = svgFor(name);
    expect(svg.getAttribute('aria-hidden'), name).toBe('true');
    expect(svg.getAttribute('focusable'), name).toBe('false');
    // no title/role: a labelled icon would be a second name for the same row
    expect(svg.querySelector('title'), name).toBeNull();
    expect(svg.getAttribute('role'), name).toBeNull();
    cleanup();
  }
});

it('carries the row’s class plus its layout class, and nothing else', () => {
  expect(svgFor('check').getAttribute('class')).toBe('tl-icon');
  cleanup();

  const { container } = render(<Icon name="gear" className="tl-chevron" />);
  expect(container.querySelector('svg')?.getAttribute('class')).toBe('tl-icon tl-chevron');
});

it('actually draws something for every name', () => {
  for (const name of ICON_NAMES) {
    const svg = svgFor(name);
    // a glyph is at least one path or circle, so the exhaustive switch cannot
    // have fallen through to an empty shape
    expect(svg.children.length, name).toBeGreaterThan(0);
    cleanup();
  }
});
