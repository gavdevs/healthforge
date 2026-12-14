// The pure/storage half of the demo media surface: filename parsing, the
// manifest validator, and the RFC 9110 Range parser. No network, no database —
// the whole file runs against the two-entry fixture.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import * as svc from './service';

const FIXTURE = new URL('./fixtures/manifest-2.json', import.meta.url).pathname;

function fixtureEntries(): Record<string, unknown>[] {
  return JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, unknown>[];
}

describe('defaultMediaDir', () => {
  it('reads HEALTHFORGE_MEDIA_DIR when it is set', () => {
    expect(svc.defaultMediaDir({ [svc.MEDIA_DIR_ENV]: '/srv/media' })).toBe('/srv/media');
  });

  it('falls back to the documented XDG-ish default', () => {
    expect(svc.defaultMediaDir({})).toBe(join(homedir(), '.local/share/healthforge/media/demos'));
    // a blank value is "not configured", not "write into the cwd"
    expect(svc.defaultMediaDir({ [svc.MEDIA_DIR_ENV]: '   ' })).toBe(
      join(homedir(), '.local/share/healthforge/media/demos'),
    );
  });
});

describe('parseDemoFilename / resolveDemoPath', () => {
  it('accepts a slug plus one allowed extension', () => {
    expect(svc.parseDemoFilename('back-squat.mp4')).toEqual({ slug: 'back-squat', ext: 'mp4' });
    expect(svc.parseDemoFilename('romanian-deadlift-rdl-2.jpg')).toEqual({
      slug: 'romanian-deadlift-rdl-2',
      ext: 'jpg',
    });
  });

  it.each([
    'Back Squat.mp4',
    'back squat.mp4',
    'back-squat.mov',
    'back-squat.mp4.jpg',
    '.jpg',
    '-leading-dash.mp4',
    'back-squat',
    'back_squat.mp4',
    '../back-squat.mp4',
    'sub/back-squat.mp4',
  ])('refuses %s', (name) => {
    expect(svc.parseDemoFilename(name)).toBeNull();
    expect(svc.resolveDemoPath('/media/demos', name)).toBeNull();
  });

  it('resolves a good name inside the media dir', () => {
    expect(svc.resolveDemoPath('/media/demos', 'back-squat.mp4')).toBe(
      '/media/demos/back-squat.mp4',
    );
  });
});

describe('the manifest validator', () => {
  it('accepts the two-entry fixture and defaults the alias list', () => {
    const entries = svc.parseManifest(readFileSync(FIXTURE, 'utf8'));
    expect(entries).toHaveLength(2);
    expect(entries[0]?.slug).toBe('back-squat');
    expect(entries[1]?.aliases).toEqual(['romanian-deadlift-rdl-2']);
    // the five required fields are enough; the rest is optional
    const minimal = svc.parseManifest(
      JSON.stringify([
        {
          slug: 'a-move',
          sha256: '0'.repeat(64),
          bytes: 1,
          source_url: 'https://example.test/a-move.mp4',
          fetched_at: '2026-12-13T04:10:00.000Z',
        },
      ]),
    );
    expect(minimal[0]?.aliases).toEqual([]);
  });

  it('rejects a body that is not JSON', () => {
    expect(() => svc.parseManifest('not json')).toThrow(svc.ManifestError);
  });

  it.each([
    ['a bad sha256', { sha256: 'abc' }],
    ['zero bytes', { bytes: 0 }],
    ['a non-numeric byte count', { bytes: '14751844' }],
    ['a non-URL source', { source_url: 'cdn/whatever.mp4' }],
    ['a malformed timestamp', { fetched_at: 'yesterday' }],
    ['a slug with a path in it', { slug: '../etc/passwd' }],
    ['an uppercase slug', { slug: 'BackSquat' }],
    ['an unknown extension', { ext: 'mov' }],
  ])('rejects %s', (_label, patch) => {
    const entries = fixtureEntries();
    entries[0] = { ...entries[0], ...patch };
    expect(() => svc.parseManifest(JSON.stringify(entries))).toThrow(svc.ManifestError);
  });

  it('rejects a manifest that names the same file twice', () => {
    const entries = fixtureEntries();
    entries.push({ ...entries[0] });
    expect(() => svc.parseManifest(JSON.stringify(entries))).toThrow(/duplicate manifest entry/);
  });

  it('reports the offending entry in the message', () => {
    const entries = fixtureEntries();
    entries[1] = { ...entries[1], bytes: -1 };
    expect(() => svc.parseManifest(JSON.stringify(entries))).toThrow(/entry \[1\.bytes\]/);
  });
});

describe('aliasTarget', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hf-media-alias-'));
    writeFileSync(join(dir, svc.MANIFEST_FILENAME), readFileSync(FIXTURE, 'utf8'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('points an alias slug at the file that actually exists', async () => {
    expect(await svc.aliasTarget(dir, { slug: 'romanian-deadlift-rdl-2', ext: 'mp4' })).toBe(
      'romanian-deadlift-rdl.mp4',
    );
  });

  it('never lets a video alias answer for a jpg', async () => {
    expect(await svc.aliasTarget(dir, { slug: 'romanian-deadlift-rdl-2', ext: 'jpg' })).toBeNull();
  });

  it('returns null for a slug nobody mentioned', async () => {
    expect(await svc.aliasTarget(dir, { slug: 'z-press', ext: 'mp4' })).toBeNull();
  });

  it('treats a missing manifest as "no aliases", not an error', async () => {
    rmSync(join(dir, svc.MANIFEST_FILENAME));
    expect(await svc.readManifest(dir)).toEqual([]);
    expect(await svc.aliasTarget(dir, { slug: 'romanian-deadlift-rdl-2', ext: 'mp4' })).toBeNull();
  });
});

describe('parseRangeHeader', () => {
  const size = 1000;

  it('serves the whole file when there is no Range header', () => {
    expect(svc.parseRangeHeader(undefined, size)).toEqual({ kind: 'full' });
    expect(svc.parseRangeHeader(null, size)).toEqual({ kind: 'full' });
    expect(svc.parseRangeHeader('  ', size)).toEqual({ kind: 'full' });
  });

  it('honours a closed range', () => {
    expect(svc.parseRangeHeader('bytes=0-99', size)).toEqual({
      kind: 'partial',
      range: { start: 0, end: 99 },
    });
  });

  it('honours an open-ended range and clamps an over-long end', () => {
    expect(svc.parseRangeHeader('bytes=900-', size)).toEqual({
      kind: 'partial',
      range: { start: 900, end: 999 },
    });
    expect(svc.parseRangeHeader('bytes=900-99999', size)).toEqual({
      kind: 'partial',
      range: { start: 900, end: 999 },
    });
  });

  it('honours a suffix range', () => {
    expect(svc.parseRangeHeader('bytes=-10', size)).toEqual({
      kind: 'partial',
      range: { start: 990, end: 999 },
    });
    // a suffix longer than the file is the whole file
    expect(svc.parseRangeHeader('bytes=-5000', size)).toEqual({
      kind: 'partial',
      range: { start: 0, end: 999 },
    });
  });

  it('is case-insensitive about the unit', () => {
    expect(svc.parseRangeHeader('BYTES=0-9', size)).toEqual({
      kind: 'partial',
      range: { start: 0, end: 9 },
    });
  });

  it.each(['items=0-9', 'bytes=abc', 'bytes=0-9,20-29', 'bytes=', 'bytes=-', 'bytes=9-0'])(
    'ignores %s as the RFC allows',
    (header) => {
      expect(svc.parseRangeHeader(header, size)).toEqual({ kind: 'full' });
    },
  );

  it('answers 416 for a range past the end of the file', () => {
    expect(svc.parseRangeHeader('bytes=1000-', size)).toEqual({ kind: 'unsatisfiable' });
    expect(svc.parseRangeHeader('bytes=5000-6000', size)).toEqual({ kind: 'unsatisfiable' });
    expect(svc.parseRangeHeader('bytes=-0', size)).toEqual({ kind: 'unsatisfiable' });
  });

  it('every range is unsatisfiable on an empty file', () => {
    expect(svc.parseRangeHeader('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' });
  });
});
