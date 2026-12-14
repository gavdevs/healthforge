/**
 * The workout shell's geometry, measured in Chromium at both widths (§9.4).
 *
 * The acceptance line for the appliance is a measurement, not an opinion:
 * **1 309.8 px of content at a 1440 viewport, 358 px at 390, no horizontal
 * overflow, rows 46 / 52 px, touch targets ≥ 44 px**. This script is how those
 * numbers are produced, so they can be reproduced by anyone instead of trusted.
 *
 * It drives a headless Chromium over CDP. Chromium is the reference because the
 * served bundle is what the owner opens: `vite dev` reports the same computed
 * styles, but the built stylesheet is what ships.
 *
 * Usage:
 *   node scripts/measure-workout-shell.mjs --base http://127.0.0.1:4173
 *   CHROMIUM_BIN=/path/to/chromium node scripts/measure-workout-shell.mjs
 *
 * `--base` must serve `apps/web`'s build (`pnpm --filter @healthforge/web build`
 * then `pnpm --filter @healthforge/web preview`), with history fallback so
 * `/workouts` resolves.
 *
 * Two things make the numbers reproducible rather than approximate:
 *
 * - the widths are set with `Emulation.setDeviceMetricsOverride`, so the viewport
 *   is exactly 1440 / 390 and not "whatever the window happened to be";
 * - the mobile case uses `mobile: true`, which is what gives a phone-width page
 *   overlay scrollbars. With a classic (15 px) scrollbar the content width would
 *   be 343 px, and the number the plan states — 358 — would be unreachable
 *   without hiding a real scrollbar from the measurement.
 *
 * The probe row is injected into the real `.tl-work` container, so the row height
 * and type sizes printed below are computed by the shipped stylesheet; the
 * container itself is the real shell, not a mock.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};

const BASE = arg('base', 'http://127.0.0.1:4173');

/** The acceptance numbers, and how far a measurement may drift. */
const EXPECT = {
  desktop: { width: 1440, content: 1309.8, gutter: 57.6, row: 46 },
  mobile: { width: 390, content: 358, gutter: 16, row: 52 },
};
const TOLERANCE = 0.51; // a browser rounds layout to 1/64 px; 0.5 is honest slack

const CANDIDATES = [
  process.env.CHROMIUM_BIN,
  '/usr/sbin/chromium',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const chromium = CANDIDATES.find((path) => existsSync(path));
if (chromium === undefined) {
  console.error('No Chromium found. Set CHROMIUM_BIN to a Chromium/Chrome binary and run again.');
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The probe: measured inside the real container, at both widths. */
// `innerHTML` below is safe by construction: every fragment is a fixed literal in
// this file, with no interpolation and no page-supplied text. It is here because
// the probe has to build the row markup the stylesheet targets, and doing it with
// createElement calls would obscure which classes are under test.
const PROBE = `(() => {
  const work = document.querySelector('.tl-work');
  if (!work) return { error: 'no .tl-work container — is this a /workouts address?' };
  const cs = getComputedStyle(work);
  const rect = work.getBoundingClientRect();
  const padLeft = parseFloat(cs.paddingLeft);
  const padRight = parseFloat(cs.paddingRight);
  const de = document.documentElement;

  const row = document.createElement('div');
  row.className = 'tl-row';
  row.innerHTML = '<svg class="tl-icon" width="20" height="20" viewBox="0 0 24 24"></svg>' +
    '<span class="tl-label tl-t15">Z Press</span>' +
    '<span class="tl-meta tl-t13">3 x 8</span>' +
    '<span class="tl-value tl-t15">8 reps</span>';
  work.appendChild(row);
  const rowHeight = row.getBoundingClientRect().height;
  const fonts = {
    label: getComputedStyle(row.querySelector('.tl-label')).fontSize,
    meta: getComputedStyle(row.querySelector('.tl-meta')).fontSize,
    value: getComputedStyle(row.querySelector('.tl-value')).fontSize,
  };

  const door = document.createElement('button');
  door.className = 'tl-row tl-door';
  door.innerHTML = '<span class="tl-door-order tl-t13">01</span>' +
    '<span class="tl-label">One set</span>' +
    '<span class="tl-meta tl-t13">3 min</span>';
  work.appendChild(door);
  const doorHeight = door.getBoundingClientRect().height;
  const doorOverflows = door.scrollWidth > door.clientWidth;

  const icon = row.querySelector('svg');
  const iconBox = icon.getBoundingClientRect();

  row.remove();
  door.remove();

  return {
    viewport: innerWidth,
    clientWidth: de.clientWidth,
    mainWidth: document.querySelector('main').getBoundingClientRect().width,
    shell: document.querySelector('.target-line-shell') ? 'target-line-shell' : null,
    columns: document.querySelectorAll('.tl-work').length,
    gutterLeft: padLeft,
    gutterRight: padRight,
    content: +(rect.width - padLeft - padRight).toFixed(2),
    scrollWidth: de.scrollWidth,
    noHorizontalOverflow: de.scrollWidth === de.clientWidth,
    rowHeight,
    doorHeight,
    doorOverflows,
    touchTargetOk: rowHeight >= 44 && doorHeight >= 44,
    iconPx: [iconBox.width, iconBox.height],
    fonts,
  };
})()`;

/** A minimal CDP client: one browser websocket, one flat session. */
class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.sessionId = null;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      const entry = this.pending.get(message.id);
      if (entry === undefined) return;
      this.pending.delete(message.id);
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
      else entry.resolve(message.result);
    });
  }

  send(method, params = {}, sessionId = this.sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId !== null) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.socket.send(JSON.stringify(payload));
    });
  }

  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.text ?? 'evaluate failed');
    return result.value;
  }
}

async function connect(port) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      const { webSocketDebuggerUrl } = await response.json();
      const socket = new WebSocket(webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', reject, { once: true });
      });
      const cdp = new Cdp(socket);
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      cdp.sessionId = sessionId;
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      return cdp;
    } catch {
      await sleep(100);
    }
  }
  throw new Error('Chromium did not expose a debugging target');
}

/** Navigate, then wait for the shell's container to exist. */
async function open(cdp, url) {
  await cdp.send('Page.navigate', { url });
  for (let attempt = 0; attempt < 200; attempt++) {
    await sleep(50);
    const ready = await cdp
      .evaluate(
        "Boolean(document.querySelector('.tl-work') || document.querySelector('.target-dashboard'))",
      )
      .catch(() => false);
    if (ready) return;
  }
  throw new Error(`${url} never rendered a shell container`);
}

const failures = [];
function check(label, actual, expected, tolerance = 0) {
  const ok = Math.abs(actual - expected) <= tolerance;
  if (!ok) failures.push(`${label}: ${actual} (expected ${expected} ±${tolerance})`);
  return ok;
}

const profile = mkdtempSync(join(tmpdir(), 'hf-measure-'));
const port = 9400 + Math.floor(Math.random() * 400);
const browser = spawn(
  chromium,
  [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-dev-shm-usage',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const results = {};
try {
  const cdp = await connect(port);

  for (const [label, expected] of Object.entries(EXPECT)) {
    const mobile = label === 'mobile';
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: expected.width,
      height: mobile ? 844 : 900,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile,
    });
    await open(cdp, `${BASE}/workouts`);
    const measured = await cdp.evaluate(PROBE);
    if (measured.error) throw new Error(measured.error);
    results[label] = measured;

    check(`${label} content`, measured.content, expected.content, TOLERANCE);
    check(`${label} gutter`, measured.gutterLeft, expected.gutter, TOLERANCE);
    check(`${label} gutter (right)`, measured.gutterRight, expected.gutter, TOLERANCE);
    check(`${label} row height`, measured.rowHeight, expected.row, 0);
    if (!measured.noHorizontalOverflow)
      failures.push(
        `${label}: horizontal overflow (${measured.scrollWidth} > ${measured.clientWidth})`,
      );
    if (!measured.touchTargetOk) failures.push(`${label}: a row is under the 44 px touch target`);
    if (measured.shell !== 'target-line-shell') failures.push(`${label}: not on the diary shell`);
    if (measured.columns !== 1) failures.push(`${label}: ${measured.columns} .tl-work columns`);
  }

  // the diary must still measure the same: that is what "the front page's design"
  // means, and a shell that widened the workouts by narrowing the diary would be
  // the opposite of the request
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: EXPECT.desktop.width,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await open(cdp, `${BASE}/diary`);
  const diary = await cdp.evaluate(`(() => {
    const column = document.querySelector('.target-dashboard');
    if (!column) return { error: 'no .target-dashboard on /diary' };
    const cs = getComputedStyle(column);
    const rect = column.getBoundingClientRect();
    return {
      content: +(rect.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)).toFixed(2),
      noHorizontalOverflow: document.documentElement.scrollWidth === document.documentElement.clientWidth,
    };
  })()`);
  if (diary.error) throw new Error(diary.error);
  results.diary = diary;
  check('diary content', diary.content, EXPECT.desktop.content, TOLERANCE);
} finally {
  browser.kill('SIGKILL');
  rmSync(profile, { recursive: true, force: true });
}

for (const [label, measured] of Object.entries(results)) {
  console.log(`\n${label}:`);
  for (const [key, value] of Object.entries(measured)) {
    console.log(`  ${key}: ${JSON.stringify(value)}`);
  }
}

if (failures.length > 0) {
  console.error(`\nWorkout shell geometry — ${failures.length} failure(s):`);
  for (const line of failures) console.error(`  ${line}`);
  process.exitCode = 1;
} else {
  console.log(
    `\nWorkout shell geometry: pass — ${EXPECT.desktop.content} px at ${EXPECT.desktop.width}, ` +
      `${EXPECT.mobile.content} px at ${EXPECT.mobile.width}, rows ` +
      `${EXPECT.desktop.row}/${EXPECT.mobile.row} px, no horizontal overflow.`,
  );
}
