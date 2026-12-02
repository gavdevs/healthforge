// P14: build the two offline artifacts from USDA FoodData Central bulk
// downloads. Public-domain data only; CI never downloads USDA datasets — this
// runs in the scheduled workflow and in tests against the committed fixture.
//
//   pnpm --dir apps/api exec tsx ../../scripts/build-food-index.ts \
//     --input ./data/usda-downloads --out ./data/packs
//
// Relative paths resolve against the REPOSITORY ROOT, never the invoking cwd:
// `pnpm --dir apps/api exec` chdirs into apps/api, and a build that silently
// wrote `apps/api/data/packs` while the server reads `./data/packs` ships an
// empty layer. One rule, no per-caller chdir.
//
// Dataset versions default to the FDC publication date encoded in the input
// filenames ("FoodData_Central_foundation_food_json_2025-10-30.json") when
// present; --foundation= / --sr-legacy= / --fndds= / --branded= override.
import { readdirSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type BuildOptions, buildFoodIndex } from '../apps/api/src/features/foods/pack-build';

/** The repo root, derived from this file's own location (scripts/..). */
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

function repoPath(value: string): string {
  return isAbsolute(value) ? value : resolve(REPO_ROOT, value);
}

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

function datasetVersion(inputDir: string, needle: string): string {
  let entries: string[];
  try {
    entries = readdirSync(inputDir);
  } catch {
    return 'unpinned';
  }
  const file = entries.find((e) => e.toLowerCase().includes(needle) && e.endsWith('.json'));
  const match = file === undefined ? null : /(\d{4}-\d{2}-\d{2})/.exec(file);
  return match?.[1] ?? 'unpinned';
}

const inputDir = repoPath(
  argValue('input') ?? process.env.USDA_DOWNLOAD_DIR ?? './data/usda-downloads',
);
const outDir = repoPath(argValue('out') ?? process.env.PACKS_DIR ?? './data/packs');
const builtAt = argValue('built-at') ?? undefined;

const opts: BuildOptions = {
  inputDir,
  outDir,
  datasets: {
    Foundation: argValue('foundation') ?? datasetVersion(inputDir, 'foundation'),
    'SR Legacy': argValue('sr-legacy') ?? datasetVersion(inputDir, 'sr_legacy'),
    'Survey (FNDDS)': argValue('fndds') ?? datasetVersion(inputDir, 'survey'),
    Branded: argValue('branded') ?? datasetVersion(inputDir, 'branded'),
  },
  ...(builtAt !== undefined ? { builtAt } : {}),
  log: (line) => console.log(line),
};

await buildFoodIndex(opts);
