// Drift guard: the typed ladder must match the read-only capture row for row.
// This reads the JSON from disk (not a copy) so a dataset or module edit that
// disagrees fails loudly. Singled = the sum of the member bands' published
// ranges; doubled = exactly twice singled — the two identities the capture
// itself was verified against.
//
// The capture exists twice under the same rows and different key names:
// `band-ladder.json` (hyphenated keys — the file the docs and the media pack
// cite) and `band_ladder.json` (underscored keys — the original scrape). Both
// are read here, so the module cannot drift from either and the pair cannot
// quietly disagree.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { bandIdForLabel } from '../utils/bandLadder';
import { LADDER_BANDS, LADDER_RUNGS } from './bandLadder';

interface CaptureRow {
  combo: string;
  singled_lb: [number, number];
  doubled_lb: [number, number];
}

interface UnderscoredCaptureRow {
  combo: string;
  lbf_singled: [number, number];
  lbf_doubled: [number, number];
}

function readCapture<T>(filename: string): T {
  return JSON.parse(
    readFileSync(
      new URL(`../../../../docs/research/harambe-catalogue/${filename}`, import.meta.url),
      'utf8',
    ),
  ) as T;
}

const CAPTURE = readCapture<CaptureRow[]>('band-ladder.json');
const UNDERSCORED = readCapture<UnderscoredCaptureRow[]>('band_ladder.json');

describe('the band ladder matches the capture', () => {
  it('is the whole 127-row chart in published order', () => {
    expect(CAPTURE).toHaveLength(127);
    expect(LADDER_RUNGS).toHaveLength(127);
    expect(LADDER_BANDS).toHaveLength(7);
    for (const [index, row] of CAPTURE.entries()) {
      const rung = LADDER_RUNGS[index];
      expect(rung, `row ${index + 1}`).toBeDefined();
      expect(rung?.id).toBe(index + 1);
      expect(rung?.label).toBe(row.combo);
      expect(rung?.lbfSingled).toEqual(row.singled_lb);
      expect(rung?.lbfDoubled).toEqual(row.doubled_lb);
    }
  });

  it('keeps the two capture files saying the same thing', () => {
    expect(UNDERSCORED).toHaveLength(CAPTURE.length);
    for (const [index, row] of CAPTURE.entries()) {
      const other = UNDERSCORED[index];
      expect(other, `row ${index + 1}`).toBeDefined();
      expect(other?.combo).toBe(row.combo);
      expect(other?.lbf_singled).toEqual(row.singled_lb);
      expect(other?.lbf_doubled).toEqual(row.doubled_lb);
    }
  });

  it('names exactly the combo members, heaviest → lightest', () => {
    for (const [index, row] of CAPTURE.entries()) {
      const parts = row.combo.split(' + ');
      const ids = parts.map((part) => bandIdForLabel(part));
      expect(
        ids.every((id) => id !== null),
        `row ${index + 1}: ${row.combo}`,
      ).toBe(true);
      expect(LADDER_RUNGS[index]?.bands).toEqual(ids);
    }
  });

  it('sums member ranges for singled and exactly doubles them', () => {
    const byId = new Map(LADDER_BANDS.map((band) => [band.id, band]));
    for (const rung of LADDER_RUNGS) {
      const [min, max] = rung.bands.reduce(
        ([lo, hi], id) => {
          const band = byId.get(id);
          if (band === undefined) throw new Error(`unknown band ${id}`);
          return [lo + band.lbfSingled[0], hi + band.lbfSingled[1]];
        },
        [0, 0],
      );
      expect(rung.lbfSingled, rung.label).toEqual([min, max]);
      expect(rung.lbfDoubled, rung.label).toEqual([min * 2, max * 2]);
    }
  });

  it('has 127 unique member sets', () => {
    const keys = LADDER_RUNGS.map((rung) => [...rung.bands].sort().join('|'));
    expect(new Set(keys).size).toBe(LADDER_RUNGS.length);
  });

  it('marks the five owner colours and leaves Black and Blue Kong dataset-only', () => {
    expect(LADDER_BANDS.filter((band) => band.ownerKit).map((band) => band.id)).toEqual([
      'orange',
      'yellow',
      'white',
      'light-green',
      'heavy-green',
    ]);
    expect(LADDER_BANDS.filter((band) => !band.ownerKit).map((band) => band.id)).toEqual([
      'black',
      'blue-kong',
    ]);
  });
});
