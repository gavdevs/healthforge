import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/**
 * The card's acceptance line is that no "missed" string reaches the bundle
 * (`docs/plans/workouts-rebuild.md` §9.1, §11; spec: "Nothing on the workout
 * surface counts a streak"). A rendered-text test only covers the screens it
 * mounts, so this walks the whole web source instead: comments may discuss the
 * word (the copy module explains why it is banned), code may not contain it.
 *
 * The file count assertion is the anti-vacuity half: a broken walk that found
 * nothing would otherwise pass.
 */

const SRC = fileURLToPath(new URL('../../', import.meta.url));

/** Strip block and line comments, so prose about the ban is not a hit. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
}

it('has no "missed" in the web source, only in comments', () => {
  const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.[jt]sx?$/.test(entry.name))
    .filter((entry) => !/\.test\.[jt]sx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));

  expect(files.length).toBeGreaterThan(50);

  const offenders = files.filter((path) => /\bmissed\b/i.test(code(readFileSync(path, 'utf8'))));
  expect(offenders).toEqual([]);
});
