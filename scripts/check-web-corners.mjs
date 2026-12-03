import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../apps/web/src/', import.meta.url));
const theme = join(src, 'index.css');
const chartUtilities = [
  /@utility water-meter-mark\s*\{\s*@apply rounded-full;\s*\}/,
  /@utility water-history-mark\s*\{\s*@apply rounded-t;\s*\}/,
];

const sources = readdirSync(src, { recursive: true, withFileTypes: true })
  .filter(
    (entry) =>
      entry.isFile() &&
      /\.(css|[jt]sx?|html)$/.test(entry.name) &&
      !/\.(test|gen)\./.test(entry.name),
  )
  .map(({ parentPath, name }) => join(parentPath, name));

const violations = [join(src, '..', 'index.html'), ...sources].flatMap((path) => {
  let code = readFileSync(path, 'utf8');
  const definitions = code.match(/--radius-ui\s*:\s*[^;]+;/g) ?? [];
  if (path === theme) {
    if (definitions.length !== 1 || definitions[0] !== '--radius-ui: 0px;') {
      return [`${path}: define --radius-ui once, at 0px`];
    }
    for (const mark of chartUtilities) code = code.replace(mark, '');
  } else if (definitions.length > 0) {
    return [`${path}: do not override --radius-ui`];
  }

  // Match the utility itself, regardless of responsive, state or arbitrary variants.
  const utilities = (code.match(/\brounded(?:-[^\s"'`<>}]+)?/g) ?? []).filter(
    (name) => name !== 'rounded-ui',
  );
  // CSS and React style props, including per-corner and logical longhands.
  const declarations = code
    .replace(/(['"])var\(--radius-ui\)\1|var\(--radius-ui\)/g, 'SHARED_RADIUS')
    .match(
      /\b(?:border(?:-[\w-]+)?-radius|border(?:[A-Z]\w*)?Radius)["']?\s*:\s*(?!\s*SHARED_RADIUS\b)/g,
    );
  return [...utilities, ...(declarations ?? [])].map((match) => `${path}: ${match}`);
});

if (violations.length > 0) {
  console.error(
    `Use rounded-ui or var(--radius-ui) for web surface corners:\n${violations.join('\n')}`,
  );
  process.exitCode = 1;
} else {
  console.log('Web surface corners: pass');
}
