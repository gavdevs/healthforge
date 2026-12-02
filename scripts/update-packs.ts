// P14: fetch the current `food-index` release assets, verify them against the
// release manifest, and atomically swap them under the packs dir. Deploy-time
// (host) or on demand — CI test jobs never download USDA data.
//
//   pnpm --dir apps/api exec tsx ../../scripts/update-packs.ts [--dir ./data/packs]
//
// Any digest failure aborts with the previous packs intact. Relative paths
// resolve against the repository root, not the invoking cwd (see
// build-food-index.ts's note).
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { updatePacks } from '../apps/api/src/features/foods/pack-update';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** `--name=value` or `--name value`; null when absent. */
function argValue(name: string): string | null {
  const flag = `--${name}`;
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === undefined) continue;
    if (a.startsWith(`${flag}=`)) return a.slice(flag.length + 1);
    if (a === flag) return args[i + 1] ?? null;
  }
  return null;
}

const rawDir = argValue('dir') ?? process.env.PACKS_DIR ?? './data/packs';
const dir = isAbsolute(rawDir) ? rawDir : resolve(REPO_ROOT, rawDir);

updatePacks({ dir })
  .then((result) => {
    console.log(
      `update-packs: ${result.updated ? 'done' : 'no change'} — built ${result.builtAt ?? 'unknown'}`,
    );
  })
  .catch((error: unknown) => {
    console.error(`update-packs: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
