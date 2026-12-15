/**
 * The workout appliance's token gate (§4.2, §9.4).
 *
 * `docs/plans/workouts-rebuild.md` closes the design's vocabulary to six type
 * sizes, seven spacing steps, one rule weight, two row heights, one icon size and
 * a 0 px corner. That is only worth writing down if a script fails when someone
 * reaches for a seventh: the surface this replaces had 7 arbitrary type sizes (77
 * of 93 uses at ≤ 12 px) and 40 distinct spacing tokens across 200 uses, i.e. no
 * scale at all, and it got that way one convenient value at a time.
 *
 * Two halves:
 *
 * 1. **`tl-work.css`** — the token block must be *exactly* the table, so adding a
 *    value is a change to this file and a review, and every spacing/size
 *    declaration in the stylesheet must read a token (or a value from the table).
 * 2. **The surface's own code** — `apps/web/src/features/workouts/**` may not set
 *    a type size, a spacing step, a row height or a corner outside the table, and
 *    every `tl-…` class it names must exist in `tl-work.css`.
 *
 * Scope is deliberately the appliance's tree, not the whole app: the diary, the
 * phone-first pages and the chart utilities have their own language and are not
 * being converted by this rebuild. W5–W7 add the screens under
 * `features/workouts`, which is why the gate already watches it while it holds
 * one module.
 *
 * Run: `node scripts/check-workout-tokens.mjs`
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const webSrc = join(root, 'apps/web/src');

const TOKENS_CSS = join(webSrc, 'tl-work.css');
const FEATURES_DIR = join(webSrc, 'features/workouts');
const ICON_FILE = join(webSrc, 'components/workouts/Icon.tsx');

/** The token table of §4.2, verbatim. The stylesheet must declare these exactly. */
const BASE_TOKENS = new Map([
  // type: 11 / 13 / 15 / 19 / 24 / clamp(34, 4vw, 56)
  ['--tl-t11', '11px'],
  ['--tl-t13', '13px'],
  ['--tl-t15', '15px'],
  ['--tl-t19', '19px'],
  ['--tl-t24', '24px'],
  ['--tl-t-h1', 'clamp(34px, 4vw, 56px)'],
  // spacing: 4 / 8 / 12 / 16 / 24 / 32 / 48
  ['--tl-s1', '4px'],
  ['--tl-s2', '8px'],
  ['--tl-s3', '12px'],
  ['--tl-s4', '16px'],
  ['--tl-s6', '24px'],
  ['--tl-s8', '32px'],
  ['--tl-s12', '48px'],
  // one rule weight, two row heights, one icon, one focus ring
  ['--tl-rule', '1px'],
  ['--tl-row-h', '46px'],
  ['--tl-icon', '20px'],
  ['--tl-stroke', '1.8'],
  ['--tl-focus', '2px'],
  // the diary's own container numbers (§4.1, design.md D4)
  ['--tl-work-max', '1512px'],
]);

/** Row height at ≤ 640 px: still a touch target (52 ≥ 44). */
const NARROW_ROW_H = '52px';

/** Every value a token may take anywhere in the stylesheet. */
const ALLOWED_TOKEN_VALUES = new Map(
  [...BASE_TOKENS].map(([name, value]) => [name, new Set([value])]),
);
ALLOWED_TOKEN_VALUES.set('--tl-row-h', new Set([BASE_TOKENS.get('--tl-row-h'), NARROW_ROW_H]));

/** The px values a spacing/size declaration may carry literally. */
const ALLOWED_PX = new Set([
  0, 1, 2, 4, 8, 11, 12, 13, 15, 16, 19, 20, 24, 32, 34, 46, 48, 52, 56, 64,
]);

/** The classes `tl-work.css` defines; code may name only these. */
const KNOWN_CLASSES = new Set([
  'tl-work',
  'tl-t11',
  'tl-t13',
  'tl-t15',
  'tl-t19',
  'tl-t24',
  'tl-t-h1',
  'tl-row',
  'tl-label',
  'tl-meta',
  'tl-value',
  'tl-icon',
  'tl-chevron',
  'tl-door',
  'tl-door-order',
  'tl-statement',
  'tl-heading',
  'tl-rule',
  'tl-skeleton',
  'tl-week',
  'tl-week-cell',
  'tl-week-day',
  'tl-week-mark',
  'tl-field',
  'tl-form-row',
  'tl-step',
  'tl-step-item',
  'tl-pin',
  // the three read screens (W7): a list, a receipt, a chart, a form
  'tl-page-head',
  'tl-list',
  'tl-chips',
  'tl-chip',
  'tl-receipt',
  'tl-receipt-ex',
  'tl-subrow',
  'tl-index',
  'tl-tag',
  'tl-steps',
  'tl-cue',
  'tl-safety',
  'tl-chart',
  'tl-form',
  'tl-input',
  'tl-field-error',
  'tl-actions',
  'tl-btn',
  'tl-status',
  // the calibration block (W8): five separate measurements and one Δ line
  'tl-cal',
  'tl-cal-head',
  'tl-cal-row',
  'tl-cal-session',
  'tl-cal-value',
  'tl-notes',
  'tl-note',
  'tl-line',
  'tl-line-head',
  'tl-week-title',
  'tl-door-block',
  'tl-sub',
  'tl-fold',
  'tl-fold-head',
  'tl-fold-mark',
  'tl-fold-facts',
  'tl-fold-body',
  'tl-figures',
]);

/** Tailwind's font-size utilities — none of them is on the scale. */
const TYPE_UTILITY = /\btext-(?:xs|sm|base|lg|xl|[2-9]xl)\b/g;
/** Arbitrary type or spacing values, e.g. `text-[0.65rem]`, `p-[7px]`. */
const ARBITRARY_TYPE = /\btext-\[[^\]]*\]/g;
const ARBITRARY_SPACING =
  /\b(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y)-\[[^\]]*\]/g;
/** Numeric spacing utilities; Tailwind's n → 4n px, so the table is {0,1,2,3,4,6,8,12}. */
const SPACING_UTILITY =
  /(^|[\s"'`])(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y)-(\d+)/g;
const SPACING_STEPS = new Set([0, 1, 2, 3, 4, 6, 8, 12]);
/** Row height is a token, never a utility: `h-11` is 44 px, not 46. */
const ROW_HEIGHT_UTILITY = /(^|[\s"'`])(?:h|min-h|max-h)-\d+/g;
/** A corner is `var(--radius-ui)` or nothing. */
const RADIUS_UTILITY = /\brounded(?:-[^\s"'`<>}]+)?/g;
const RADIUS_DECLARATION = /\b(?:borderRadius|border(?:-[\w-]+)?-radius)\s*[:=]\s*([^;}\n]+)/g;

const violations = [];
const fail = (file, message) => violations.push(`${relative(root, file)}: ${message}`);

// ── 1. the stylesheet ────────────────────────────────────────────────────────

function checkStylesheet(file) {
  const css = readFileSync(file, 'utf8');

  // the token block: the first `.tl-work {` rule, compared name-by-name
  const blockStart = css.indexOf('.tl-work {');
  if (blockStart < 0) {
    fail(file, 'no `.tl-work {` block — the token table has to live there');
    return;
  }
  const blockEnd = css.indexOf('\n}', blockStart);
  const block = css.slice(blockStart, blockEnd);
  const declared = new Map(
    [...block.matchAll(/(--tl-[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [
      name,
      value.trim(),
    ]),
  );

  for (const [name, value] of BASE_TOKENS) {
    if (!declared.has(name)) fail(file, `token block is missing ${name}: ${value}`);
    else if (declared.get(name) !== value)
      fail(file, `${name} is ${declared.get(name)}, the table says ${value}`);
  }
  for (const [name, value] of declared) {
    if (!BASE_TOKENS.has(name))
      fail(file, `${name}: ${value} is not in the token table (§4.2 — a new value is a review)`);
  }

  // any token declared anywhere else must still be one the table knows, at a value it allows
  for (const [, name, value] of css.matchAll(/(--tl-[\w-]+)\s*:\s*([^;]+);/g)) {
    const allowed = ALLOWED_TOKEN_VALUES.get(name);
    if (allowed === undefined) {
      fail(file, `${name} is not in the token table`);
    } else if (!allowed.has(value.trim())) {
      fail(file, `${name}: ${value.trim()} is not one of ${[...allowed].join(' | ')}`);
    }
  }
  if (
    !new RegExp(`@media \\(max-width: 640px\\)[\\s\\S]*--tl-row-h:\\s*${NARROW_ROW_H};`).test(css)
  ) {
    fail(file, `the ≤ 640 px block must set --tl-row-h: ${NARROW_ROW_H}`);
  }

  // spacing/size declarations read a token, or a value from the table
  const SIZED =
    /^(?:font-size|line-height|padding|padding-(?:block|inline)(?:-(?:start|end))?|margin|margin-(?:block|inline)(?:-(?:start|end))?|gap|row-gap|column-gap|height|min-height|max-height|border|border-(?:top|right|bottom|left)(?:-width)?)$/;
  for (const [, property, value] of css.matchAll(/([\w-]+)\s*:\s*([^;{}]+);/g)) {
    if (!SIZED.test(property)) continue;
    for (const [, px] of value.matchAll(/(\d+(?:\.\d+)?)px/g)) {
      if (!ALLOWED_PX.has(Number(px))) {
        fail(file, `${property}: ${value.trim()} — ${px}px is not in the token table`);
      }
    }
  }

  // corners: the app-wide 0 px, by the shared token only
  for (const [declaration] of css.matchAll(RADIUS_DECLARATION)) {
    if (!declaration.includes('var(--radius-ui)')) {
      fail(file, `corner declared as ${declaration.trim()} — use var(--radius-ui)`);
    }
  }
}

// ── 2. the surface's code ────────────────────────────────────────────────────

function checkSource(file) {
  const code = readFileSync(file, 'utf8');
  const scan = (pattern, message) => {
    for (const [match] of code.matchAll(pattern)) fail(file, `${match} — ${message}`);
  };

  scan(TYPE_UTILITY, 'type sizes come from the tl-t… classes (§4.2)');
  scan(ARBITRARY_TYPE, 'no arbitrary type values (§4.2)');
  scan(ARBITRARY_SPACING, 'no arbitrary spacing values (§4.2)');
  for (const [, lead, step] of code.matchAll(SPACING_UTILITY)) {
    if (!SPACING_STEPS.has(Number(step))) {
      fail(
        file,
        `${lead.trim()}${' '}spacing step ${step} (${Number(step) * 4}px) is not in 4/8/12/16/24/32/48`,
      );
    }
  }
  scan(ROW_HEIGHT_UTILITY, 'row height is var(--tl-row-h) in tl-work.css, not a utility');
  for (const [match] of code.matchAll(RADIUS_UTILITY)) {
    if (match !== 'rounded-ui')
      fail(file, `${match} — corners are var(--radius-ui), i.e. rounded-ui`);
  }
  for (const [, declaration] of code.matchAll(RADIUS_DECLARATION)) {
    if (!declaration.includes('var(--radius-ui)')) {
      fail(file, `corner declared as ${declaration.trim()} — use var(--radius-ui)`);
    }
  }
  // every tl- class named here must exist in the stylesheet
  for (const [match] of code.matchAll(/\btl-[a-z0-9-]+/g)) {
    if (!KNOWN_CLASSES.has(match)) fail(file, `${match} is not a class tl-work.css defines`);
  }
}

// ── run ──────────────────────────────────────────────────────────────────────

for (const required of [TOKENS_CSS, ICON_FILE]) {
  if (!existsSync(required)) fail(required, 'expected file is missing');
}
if (!existsSync(FEATURES_DIR) || !statSync(FEATURES_DIR).isDirectory()) {
  fail(FEATURES_DIR, 'expected directory is missing');
}

if (existsSync(TOKENS_CSS)) checkStylesheet(TOKENS_CSS);

const sources = existsSync(FEATURES_DIR)
  ? readdirSync(FEATURES_DIR, { recursive: true, withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() && /\.[jt]sx?$/.test(entry.name) && !/\.test\.[jt]sx?$/.test(entry.name),
      )
      .map(({ parentPath, name }) => join(parentPath, name))
  : [];
if (existsSync(ICON_FILE)) sources.push(ICON_FILE);

for (const file of sources) checkSource(file);

if (violations.length > 0) {
  console.error(
    `Workout surface tokens — ${violations.length} violation(s) of the token table in\n` +
      'docs/plans/workouts-rebuild.md §4.2:\n' +
      violations.map((line) => `  ${line}`).join('\n'),
  );
  process.exitCode = 1;
} else {
  console.log(
    `Workout surface tokens: pass (${sources.length} source file(s) + tl-work.css, ` +
      `${BASE_TOKENS.size} tokens)`,
  );
}
