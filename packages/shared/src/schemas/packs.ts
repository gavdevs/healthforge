import { z } from 'zod';

// P14: the offline food layer. Two read-only, USDA-derived artifacts live
// beside a committed manifest that names their digests, byte sizes, row
// counts, and the upstream dataset versions they were built from. The loader
// verifies the files against this manifest; nothing here is ever served
// unverified.

export const PACK_MANIFEST_FORMAT = 'healthforge-pack-manifest';
export const PACK_MANIFEST_VERSION = 1;

export const PackDatasetVersionSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
});
export type PackDatasetVersion = z.infer<typeof PackDatasetVersionSchema>;

export const PackArtifactSchema = z.object({
  // A bare file name, never a path: this field is joined onto the packs dir by
  // the loader and by update-packs' rename, so `../` here would read or write
  // outside it. The digest system cannot defend against it — whoever cuts the
  // release also writes the manifest.
  file: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'a bare file name (no directory separators)'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().positive(),
  rows: z.number().int().nonnegative(),
});
export type PackArtifact = z.infer<typeof PackArtifactSchema>;

/** The two artifacts, named separately — never one fused blob. */
export const PACK_ARTIFACT_KEYS = ['foodIndex', 'gtins'] as const;
export type PackArtifactKey = (typeof PACK_ARTIFACT_KEYS)[number];

export const PackManifestSchema = z.object({
  format: z.literal(PACK_MANIFEST_FORMAT),
  version: z.literal(PACK_MANIFEST_VERSION),
  /** ISO build time of this artifact set (freshness is surfaced, not enforced) */
  builtAt: z.string().min(1),
  datasets: z.object({
    foodIndex: z.array(PackDatasetVersionSchema),
    gtins: z.array(PackDatasetVersionSchema),
  }),
  artifacts: z.object({
    foodIndex: PackArtifactSchema,
    gtins: PackArtifactSchema,
  }),
});
export type PackManifest = z.infer<typeof PackManifestSchema>;

export const PackArtifactStateSchema = z.enum(['serving', 'missing', 'corrupt']);
export type PackArtifactState = z.infer<typeof PackArtifactStateSchema>;

export const PackArtifactStatusSchema = z.object({
  key: z.enum(PACK_ARTIFACT_KEYS),
  file: z.string().nullable(),
  state: PackArtifactStateSchema,
  /** why the artifact is not serving (absent file, digest mismatch) */
  reason: z.string().nullable(),
  builtAt: z.string().nullable(),
  datasets: z.array(PackDatasetVersionSchema),
  rows: z.number().int().nonnegative().nullable(),
  bytes: z.number().int().nonnegative().nullable(),
});
export type PackArtifactStatus = z.infer<typeof PackArtifactStatusSchema>;

export const PackStatusSchema = z.object({
  foodIndex: PackArtifactStatusSchema,
  gtins: PackArtifactStatusSchema,
});
export type PackStatus = z.infer<typeof PackStatusSchema>;

/**
 * A barcode answered by the GTIN pack. Deliberately carries name, brand,
 * kcal per serving, and the serving description — nothing a label did not
 * say. Absent macros are absent, never zero.
 */
export const PackBarcodeHitSchema = z.object({
  barcode: z.string().min(1),
  name: z.string().min(1),
  brand: z.string().nullable(),
  kcalPerServing: z.number().finite().nonnegative(),
  servingDescription: z.string().min(1),
});
export type PackBarcodeHit = z.infer<typeof PackBarcodeHitSchema>;
