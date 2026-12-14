// Builds the five standalone Helios web mockups from _build/ parts.
//
//   node docs/design/helios-web/_build/build.mjs
//
// Each output file is fully self-contained: inline CSS, inline script, no
// fonts, no CDN, no network request. Edit the parts here, never the generated
// files, so a revision cannot drift between pages.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..');
const style = readFileSync(join(here, 'style.css'), 'utf8');

const NAV = [
  ['Today', '#today'],
  ['Workouts', '#workouts'],
  ['Plans', '#plans'],
  ['Check-in', '#checkin'],
  ['Progress', '#progress'],
  ['Recipes', '#recipes'],
  ['Data', '#data'],
];

const PAGES = [
  {
    file: 'today',
    title: 'Today’s workout — Helios web design',
    route: '/workouts',
    subtitle: 'three doors, if–then plan, week strip, band work',
    state: 'lapse',
    states: [
      ['lapse', 'after a lapse'],
      ['rest', 'rest day'],
      ['no-plan', 'no plan'],
      ['done', 'recorded'],
    ],
  },
  {
    file: 'session',
    title: 'Session — Helios web design',
    route: '/workouts · session open',
    subtitle: 'guided log, per-set setup, last-time recall, rest timer',
    state: 'logging',
    states: [
      ['logging', 'logging'],
      ['partial', 'partial saved'],
      ['error', 'save failed'],
    ],
  },
  {
    file: 'exercise-detail',
    title: 'Z Press — Helios web design',
    route: '/workouts/exercise/$exerciseId',
    subtitle: 'how-to, last 5 performances, one chart mode at a time',
    state: 'default',
    states: [
      ['default', 'with history'],
      ['no-history', 'never logged'],
      ['missing-basis', 'no range recorded'],
    ],
  },
  {
    file: 'equipment',
    title: 'Equipment — Helios web design',
    route: '/workouts/equipment',
    subtitle: 'bands, plates, ropes, spacers — imperial entry',
    state: 'list',
    states: [
      ['list', 'list'],
      ['form', 'add a band'],
      ['error', 'validation'],
    ],
  },
  {
    file: 'history',
    title: 'History — Helios web design',
    route: '/workouts · history',
    subtitle: 'sessions, receipts, effort comparison',
    state: 'default',
    states: [
      ['default', '12 sessions'],
      ['empty', 'no sessions'],
    ],
  },
];

const brand = `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
  <rect width="24" height="24" fill="var(--ink)"></rect>
  <path d="M5 7h14M5 12h10M5 17h7M15 5v14" stroke="var(--paper)" stroke-width="1.6"></path>
</svg>`;

const script = `<script>
(() => {
  const body = document.body;
  const stateButtons = [...document.querySelectorAll('[data-setstate]')];
  const stateIds = stateButtons.map((b) => b.dataset.setstate);

  function applyState(state) {
    if (!stateIds.includes(state)) state = body.dataset.state;
    body.dataset.state = state;
    for (const el of document.querySelectorAll('[data-when]')) {
      el.hidden = !el.dataset.when.split(/\\s+/).includes(state);
    }
    for (const btn of stateButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.setstate === state));
    }
    for (const field of document.querySelectorAll('[data-error-field]')) {
      field.setAttribute('aria-invalid', String(state === 'error'));
    }
  }

  for (const btn of stateButtons) {
    btn.addEventListener('click', () => applyState(btn.dataset.setstate));
  }
  applyState((location.hash || '').replace('#', '') || body.dataset.state);

  // Keep today's cell in view when the week strip scrolls sideways.
  const week = document.querySelector('.week');
  const today = week && week.querySelector('[data-kind="today"]');
  if (week && today && week.scrollWidth > week.clientWidth) {
    week.scrollLeft = Math.max(0, today.offsetLeft - 16);
  }

  for (const list of document.querySelectorAll('[role="tablist"]')) {
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const select = (tab) => {
      for (const t of tabs) {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        const panel = document.getElementById(t.getAttribute('aria-controls'));
        if (panel) panel.hidden = !on;
      }
    };
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => select(tab));
      tab.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const step = event.key === 'ArrowRight' ? 1 : -1;
        const next = tabs[(i + step + tabs.length) % tabs.length];
        next.focus();
        select(next);
      });
    });
    select(tabs.find((t) => t.getAttribute('aria-selected') === 'true') ?? tabs[0]);
  }
})();
</script>`;

function shell(page, bodyHtml) {
  const stateIds = page.states.map(([id]) => id);

  // A data-when value that names no state would hide content in every state.
  for (const match of bodyHtml.matchAll(/data-when="([^"]+)"/g)) {
    for (const token of match[1].split(/\s+/)) {
      if (!stateIds.includes(token)) {
        throw new Error(`${page.file}: data-when="${token}" is not a state (${stateIds.join(', ')})`);
      }
    }
  }

  const stateButtons = page.states
    .map(
      ([id, label]) =>
        `<button type="button" class="artifact__btn" data-setstate="${id}" aria-pressed="${
          id === page.state ? 'true' : 'false'
        }">${label}</button>`,
    )
    .join('\n        ');

  const nav = NAV.map(
    ([label, href]) =>
      `<a class="nav__link" href="${href}"${
        label === 'Workouts' ? ' aria-current="page"' : ''
      }>${label}</a>`,
  ).join('\n        ');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${page.title}</title>
<meta name="description" content="HealthForge Helios workout surface mockup — ${page.route}. Mock data only.">
<style>
${style}
</style>
</head>
<body data-state="${page.state}" data-page="${page.file}">
<a class="skip" href="#main">Skip to content</a>

<div class="artifact" role="region" aria-label="Design artifact notes">
  <div class="artifact__inner">
    <p class="artifact__label">
      <strong>Design artifact</strong> · route <span class="num">${page.route}</span> · ${page.subtitle} ·
      mock data · draw at <span class="num">1440 px</span>, check at <span class="num">390 px</span>
    </p>
    <div class="artifact__states" role="group" aria-label="Page state">
      <span>state</span>
      ${stateButtons}
    </div>
  </div>
</div>

<header class="mast">
  <div class="mast__inner">
    <a class="brand" href="#today">${brand} HealthForge</a>
    <nav class="nav" aria-label="Main">
        ${nav}
    </nav>
    <p class="mast__meta">
      <span class="num">Fri 11 Dec</span>
      <button type="button" class="units" aria-label="Units: imperial — pounds, pounds-force, inches. Change units">
        Imperial · lb / lbf / in
      </button>
    </p>
  </div>
</header>

<main class="page" id="main">
${bodyHtml}
</main>

<footer class="colophon">
  <div class="colophon__inner">
    <span>HealthForge · Helios web design · <code>docs/design/helios-web/${page.file}.html</code></span>
    <span>Mock data only — no owner data · imperial: lb, lbf, in · square corners, no gradients</span>
    <span>Generated from <code>_build/</code>: edit the parts, run <code>node _build/build.mjs</code></span>
  </div>
</footer>

${script}
</body>
</html>
`;
}

let total = 0;
for (const page of PAGES) {
  const body = readFileSync(join(here, 'pages', `${page.file}.html`), 'utf8');
  const html = shell(page, body);
  const target = join(out, `${page.file}.html`);
  writeFileSync(target, html);
  total += Buffer.byteLength(html);
  console.log(`${page.file}.html  ${Buffer.byteLength(html)} bytes  states: ${page.states
    .map(([id]) => id)
    .join(', ')}`);
}
console.log(`total ${total} bytes`);
