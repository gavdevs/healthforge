// The photo half of the ingest pipeline (FR-5 fences): decode through sharp,
// re-encode with no metadata written — EXIF/XMP/ICC never survive because
// they are never written — bake orientation first via .rotate(), cap the
// stored edge, and generate the thumbnail at ingest. Files land as
// UUID-named JPEGs; original filenames are never stored anywhere.

import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { PHOTO_MAX_EDGE, PHOTO_THUMB_EDGE } from '@healthforge/shared/schemas';
import type { Sharp } from 'sharp';
import sharp from 'sharp';

export interface StoredPhotoFiles {
  /** bare filename of the full image inside the photos dir */
  path: string;
  /** bare filename of the thumbnail */
  thumbPath: string;
  width: number;
  height: number;
  bytes: number;
}

/** The one-and-only shape a stored photo filename is allowed to have. */
export const SAFE_STORED_FILENAME = /^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/;

export function resolveStoredPath(photosDir: string, filename: string): string | null {
  if (!SAFE_STORED_FILENAME.test(filename)) return null;
  const root = resolve(photosDir);
  const full = resolve(photosDir, filename);
  // belt and braces: a matching filename can never traverse, but the
  // resolved path must still sit inside the photos dir
  if (full !== root && !full.startsWith(`${root}${sep}`)) return null;
  return full;
}

async function encode(buffer: Buffer): Promise<{
  full: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
}> {
  // decode failures (random bytes, truncated files, unsupported formats)
  // surface here — the declared content-type was never the truth
  try {
    const rotated: Sharp = sharp(buffer).rotate();
    const probe = await rotated.clone().metadata();
    const [full, thumb] = await Promise.all([
      rotated
        .clone()
        .resize(PHOTO_MAX_EDGE, PHOTO_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toBuffer(),
      rotated
        .clone()
        .resize(PHOTO_THUMB_EDGE, PHOTO_THUMB_EDGE, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer(),
    ]);
    return { full, thumb, width: probe.width ?? 0, height: probe.height ?? 0 };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`the file is not a decodable image (${message})`);
  }
}

/** Strip-then-store: re-encode full + thumbnail under the photos dir. */
export async function storePhoto(photosDir: string, buffer: Buffer): Promise<StoredPhotoFiles> {
  const stem = randomUUID();
  const { full, thumb, width, height } = await encode(buffer);
  mkdirSync(photosDir, { recursive: true });
  const path = `${stem}.jpg`;
  const thumbPath = `${stem}-thumb.jpg`;
  await writeFile(join(photosDir, path), full);
  await writeFile(join(photosDir, thumbPath), thumb);
  return { path, thumbPath, width, height, bytes: full.length };
}

/** Best-effort removal of both files — ENOENT is not an error here. */
export async function deletePhotoFiles(
  photosDir: string,
  photo: { path: string; thumbPath: string },
): Promise<void> {
  for (const filename of [photo.path, photo.thumbPath]) {
    const resolved = resolveStoredPath(photosDir, filename);
    if (resolved === null) continue;
    await unlink(resolved).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// EXIF/XMP probe builder — test + script tooling (nothing here runs on the
// ingest path). Produces a real, parser-readable EXIF APP1 (Make, Model,
// DateTime, ImageDescription, Orientation) plus an XMP APP1 and a COM
// segment, all carrying the PRIVACY_PROBE needle so byte scans can assert
// the ingest stripped every channel: the fence is verified against bytes,
// not against a library's interpretation of absence.
// ---------------------------------------------------------------------------

export const PRIVACY_PROBE = 'PrivacyProbe';

/** A minimal, well-formed little-endian TIFF IFD writer. */
function tiffIfd(entries: Array<{ tag: number; type: number; data: Buffer }>): Buffer {
  const typeSizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
  const header = Buffer.alloc(8);
  header.write('II*\0', 0, 'latin1');
  header.writeUInt32LE(8, 4); // IFD0 offset

  const ifd = Buffer.alloc(2 + entries.length * 12 + 4);
  ifd.writeUInt16LE(entries.length, 0);
  let dataArea = Buffer.alloc(0);
  entries.forEach((entry, i) => {
    const base = 2 + i * 12;
    ifd.writeUInt16LE(entry.tag, base);
    ifd.writeUInt16LE(entry.type, base + 2);
    ifd.writeUInt32LE(entry.data.length, base + 4);
    if (entry.data.length * (typeSizes[entry.type] ?? 1) <= 4) {
      entry.data.copy(ifd, base + 8);
      ifd.fill(0, base + 8 + entry.data.length, base + 12);
    } else {
      ifd.writeUInt32LE(ifd.length + dataArea.length, base + 8);
      dataArea = Buffer.concat([dataArea, entry.data]);
    }
  });
  ifd.writeUInt32LE(0, ifd.length - 4); // no next IFD
  return Buffer.concat([header, ifd, dataArea]);
}

function ascii(value: string): Buffer {
  return Buffer.concat([Buffer.from(value, 'latin1'), Buffer.from([0])]);
}

function segment(marker: number, payload: Buffer): Buffer {
  const len = Buffer.alloc(2);
  len.writeUInt16BE(payload.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), len, payload]);
}

/**
 * Splice a probe payload into a clean JPEG: an EXIF APP1 (Make/Model/
 * DateTime/ImageDescription with a fake GPS reading, Orientation 6), an XMP
 * APP1, and a COM segment — all byte-visible and all carrying PRIVACY_PROBE.
 */
export function splicePrivacyProbe(cleanJpeg: Buffer, orientation = 6): Buffer {
  const orientationData = Buffer.alloc(2);
  orientationData.writeUInt16LE(orientation);
  const exifTiff = tiffIfd([
    { tag: 0x010f, type: 2, data: ascii(`${PRIVACY_PROBE}-Make`) },
    { tag: 0x0110, type: 2, data: ascii('HF-Synthetic') },
    { tag: 0x0132, type: 2, data: ascii('2026:11:29 08:00:00') },
    { tag: 0x0112, type: 3, data: orientationData },
    { tag: 0x9286, type: 7, data: ascii(`gps:61.1339,-149.9033 ${PRIVACY_PROBE}`) },
  ]);
  const exifSegment = segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exifTiff]));

  const xmpXml = Buffer.from(
    `<?xpacket?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description>${PRIVACY_PROBE} gps=61.13,-149.90</rdf:Description></rdf:RDF></x:xmpmeta>`,
    'latin1',
  );
  const xmpSegment = segment(
    0xe1,
    Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), xmpXml]),
  );
  const comSegment = segment(0xfe, Buffer.from(`${PRIVACY_PROBE}-COM`, 'latin1'));

  if (cleanJpeg.subarray(0, 2).toString('latin1') !== '\u00ff\u00d8') {
    throw new Error('probe splice needs a clean JPEG (FFD8 SOI)');
  }
  return Buffer.concat([
    cleanJpeg.subarray(0, 2),
    exifSegment,
    xmpSegment,
    comSegment,
    cleanJpeg.subarray(2),
  ]);
}

/** Byte-level probes for the ingest's strip-then-store proof. */
export const PROBE_NEEDLES = [
  'Exif\0\0',
  'ns.adobe.com/xap/1.0/',
  `${PRIVACY_PROBE}-Make`,
  `${PRIVACY_PROBE}-COM`,
  'gps:61.1339',
  '\u00ff\u00fe', // any COM marker — JPEG byte stuffing keeps FF FE out of entropy data
];

export function probesAreGone(stored: Buffer): { ok: boolean; found: string[] } {
  const found = PROBE_NEEDLES.filter((needle) => stored.includes(Buffer.from(needle, 'latin1')));
  return { ok: found.length === 0, found };
}
