// The demo media pack (Phase 5A): the on-disk side of the local video surface.
//
// Files are Harambe System's copyrighted demos, fetched by
// apps/api/scripts/fetch-demo-media.mjs into HEALTHFORGE_MEDIA_DIR (default
// ~/.local/share/healthforge/media/demos) for the owner's personal offline use.
// They are never committed, never redistributed, and never served outside the
// owner's own instances — see docs/research/harambe-media-policy.md.
//
// Everything here is pure or filesystem-only: no network, no database. That is
// what lets the tests run offline against a two-entry manifest fixture.

import { open, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { z } from 'zod';

/** Where the pack lives; the fetch script and this route must agree. */
export const MEDIA_DIR_ENV = 'HEALTHFORGE_MEDIA_DIR';
export const MANIFEST_FILENAME = 'manifest.json';

/** The two extensions the demo surface serves, and nothing else. */
export const DEMO_TYPES = { mp4: 'video/mp4', jpg: 'image/jpeg' } as const;
export type DemoExtension = keyof typeof DEMO_TYPES;

/** One filename segment: a catalogue slug plus one allowed extension. */
export const DEMO_FILENAME = /^([a-z0-9][a-z0-9-]{0,63})\.(mp4|jpg)$/;
/** A slug on its own — what the manifest carries. */
export const DEMO_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

export type DemoFilename = { slug: string; ext: DemoExtension };

export function defaultMediaDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env[MEDIA_DIR_ENV]?.trim();
  if (configured !== undefined && configured !== '') return configured;
  return join(homedir(), '.local/share/healthforge/media/demos');
}

export function contentTypeFor(ext: DemoExtension): string {
  return DEMO_TYPES[ext];
}

export function parseDemoFilename(filename: string): DemoFilename | null {
  const match = DEMO_FILENAME.exec(filename);
  if (match === null) return null;
  const [, slug, ext] = match;
  if (slug === undefined || ext === undefined) return null;
  return { slug, ext: ext as DemoExtension };
}

/**
 * Resolve one filename inside the media dir, or null. The strict filename
 * pattern already makes traversal impossible; the containment check is the
 * belt to that pair of braces (the same shape photoStore uses).
 */
export function resolveDemoPath(mediaDir: string, filename: string): string | null {
  if (!DEMO_FILENAME.test(filename)) return null;
  const root = resolve(mediaDir);
  const full = resolve(mediaDir, filename);
  if (full !== root && !full.startsWith(`${root}${sep}`)) return null;
  return full;
}

// ---------------------------------------------------------------------------
// manifest
// ---------------------------------------------------------------------------

/**
 * One fetched file. The five fields the card asks for are required; the rest is
 * what the fetch script records so a re-run and an alias lookup work.
 */
export const ManifestEntrySchema = z.object({
  slug: z.string().regex(DEMO_SLUG),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'expected a lowercase hex sha256'),
  bytes: z.number().int().positive(),
  source_url: z.url(),
  fetched_at: z.iso.datetime(),
  kind: z.enum(['video', 'thumb']).optional(),
  ext: z.enum(['mp4', 'jpg']).optional(),
  exercise_id: z.string().optional(),
  catalogue_index: z.number().int().nonnegative().optional(),
  /** other cards' slugs that point at the same bytes (the catalogue shares two videos) */
  aliases: z.array(z.string().regex(DEMO_SLUG)).default([]),
});

export type ManifestEntry = z.infer<typeof ManifestEntrySchema>;

export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestError';
  }
}

/** The one name a file has on disk: the slug and its extension. */
export function manifestFilename(entry: { slug: string; ext?: string | undefined }): string {
  return `${entry.slug}.${entry.ext ?? 'mp4'}`;
}

/**
 * Validate a manifest body. Throws ManifestError with a readable message on the
 * first bad entry, or on a duplicate filename — a manifest that names the same
 * file twice is a bug in the fetch, not something to serve.
 */
export function parseManifest(json: string): ManifestEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new ManifestError(
      `manifest.json is not valid JSON (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  const result = z.array(ManifestEntrySchema).safeParse(parsed);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.length === 0 ? 'manifest.json' : `entry [${issue?.path.join('.')}]`;
    throw new ManifestError(`${where}: ${issue?.message ?? 'invalid'}`);
  }
  const seen = new Set<string>();
  for (const entry of result.data) {
    const filename = manifestFilename(entry);
    if (seen.has(filename)) throw new ManifestError(`duplicate manifest entry for ${filename}`);
    seen.add(filename);
  }
  return result.data;
}

/** The manifest, or [] when the pack has not been fetched yet. */
export async function readManifest(mediaDir: string): Promise<ManifestEntry[]> {
  let text: string;
  try {
    text = await readFile(join(mediaDir, MANIFEST_FILENAME), 'utf8');
  } catch {
    return [];
  }
  return parseManifest(text);
}

/**
 * A card whose slug has no file of its own but whose bytes live under another
 * slug (two catalogue cards share one video). Returns the filename to serve, or
 * null. The extension must agree: a jpg never answers for an mp4.
 */
export async function aliasTarget(
  mediaDir: string,
  filename: DemoFilename,
): Promise<string | null> {
  const entries = await readManifest(mediaDir);
  for (const entry of entries) {
    if (entry.aliases.includes(filename.slug) && (entry.ext ?? 'mp4') === filename.ext) {
      return manifestFilename(entry);
    }
  }
  return null;
}

export interface ResolvedDemoFile {
  /** absolute path on disk */
  path: string;
  size: number;
}

/**
 * The request-time resolution: the file itself, else an alias target, else null
 * (which the route answers with 404 — never a redirect, never a proxy).
 */
export async function resolveDemoFile(
  mediaDir: string,
  filename: string,
): Promise<ResolvedDemoFile | null> {
  const parsed = parseDemoFilename(filename);
  if (parsed === null) return null;

  const direct = resolveDemoPath(mediaDir, filename);
  const found = direct === null ? null : await fileInfo(direct);
  if (found !== null) return found;

  const alias = await aliasTarget(mediaDir, parsed);
  if (alias === null) return null;
  const aliased = resolveDemoPath(mediaDir, alias);
  return aliased === null ? null : fileInfo(aliased);
}

async function fileInfo(path: string): Promise<ResolvedDemoFile | null> {
  try {
    const info = await stat(path);
    return info.isFile() ? { path, size: info.size } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// byte ranges
// ---------------------------------------------------------------------------

export interface ByteRange {
  /** inclusive */
  start: number;
  /** inclusive */
  end: number;
}

export type RangePlan =
  | { kind: 'full' }
  | { kind: 'partial'; range: ByteRange }
  | { kind: 'unsatisfiable' };

/**
 * RFC 9110 §14: one `bytes=` range we can honour, `full` when the header is
 * absent, malformed, another unit or a multi-range set (all of which a server is
 * allowed to ignore), and `unsatisfiable` only when a well-formed range misses
 * the file entirely — that one earns a 416.
 */
export function parseRangeHeader(header: string | null | undefined, size: number): RangePlan {
  const value = header?.trim() ?? '';
  if (value === '') return { kind: 'full' };
  const bytes = /^bytes=(.+)$/i.exec(value);
  if (bytes === null) return { kind: 'full' };
  const [, specList] = bytes;
  if (specList === undefined) return { kind: 'full' };
  const specs = specList
    .split(',')
    .map((spec) => spec.trim())
    .filter((spec) => spec !== '');
  const only = specs.length === 1 ? specs[0] : undefined;
  if (only === undefined) return { kind: 'full' };
  const shapes = /^(\d*)-(\d*)$/.exec(only);
  if (shapes === null) return { kind: 'full' };
  const [, rawStart, rawEnd] = shapes;
  if (rawStart === undefined || rawEnd === undefined) return { kind: 'full' };
  if (rawStart === '' && rawEnd === '') return { kind: 'full' };
  if (size <= 0) return { kind: 'unsatisfiable' };

  if (rawStart === '') {
    // `bytes=-N`: the last N bytes
    const suffix = Number.parseInt(rawEnd, 10);
    if (suffix === 0) return { kind: 'unsatisfiable' };
    return { kind: 'partial', range: { start: Math.max(0, size - suffix), end: size - 1 } };
  }

  const start = Number.parseInt(rawStart, 10);
  const end = rawEnd === '' ? size - 1 : Number.parseInt(rawEnd, 10);
  if (start >= size) return { kind: 'unsatisfiable' };
  if (end < start) return { kind: 'full' };
  return { kind: 'partial', range: { start, end: Math.min(end, size - 1) } };
}

/** Read exactly one range off disk — never the whole file for a 206. */
export async function readSlice(path: string, range: ByteRange): Promise<Buffer> {
  const length = range.end - range.start + 1;
  const buffer = Buffer.alloc(length);
  const handle = await open(path, 'r');
  try {
    let read = 0;
    while (read < length) {
      const { bytesRead } = await handle.read(buffer, read, length - read, range.start + read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    return buffer.subarray(0, read);
  } finally {
    await handle.close();
  }
}
