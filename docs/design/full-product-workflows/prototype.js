const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const app = $('#app');
const stage = $('#stage');
const pathMenu = $('#demo-path');
const params = new URLSearchParams(location.search);
const surfaces = {
  desktop: 'Desktop web · Responsive preview',
  narrow: 'Narrow web · Up to 390 px',
  lp3: 'Light Phone III · 411 × 472 px canvas',
};
const storageKey = 'healthforge-workflow-walkthrough-v2';
const paths = [...pathMenu.options].map((option) => option.value);
const sessionPaths = ['offline', 'errors'];
const blankSets = () => ({
  p1: '',
  p2: '',
  p3: '',
  b1: '',
  b2: '',
  b3: '',
  load: '',
  rom: '',
  stack: '',
  pressSetup: '',
});

function seed(path) {
  const logging = sessionPaths.includes(path);
  const approvalError = path === 'approval-error';
  return {
    path,
    screen: logging ? 'logger' : approvalError ? 'diff' : path === 'units' ? 'settings' : 'today',
    surface: 'desktop',
    units: 'imperial',
    schedule: logging || approvalError ? 'Tuesday' : '',
    candidate: logging || approvalError,
    approved: logging,
    revision: false,
    confirm: false,
    draftSets: blankSets(),
    saved: null,
    earlier: null,
    pending: null,
    paused: false,
    offline: path === 'offline',
    failSave: path === 'errors',
    failApproval: approvalError,
    issue: '',
    finishPartial: false,
    water: 500,
    weight: 80.3,
    food: 0,
    recipeGrams: 0,
    recipe: false,
  };
}
function readState() {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey));
  } catch {
    return null;
  }
}
const previous = readState();
const initialPath = paths.includes(params.get('path'))
  ? params.get('path')
  : (previous?.path ?? 'coach');
let state = !params.has('path') && previous ? previous : seed(initialPath);
if (Object.hasOwn(surfaces, params.get('surface'))) state.surface = params.get('surface');
const persist = () => {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    /* The open walkthrough still works with storage disabled. */
  }
};
const active = () =>
  state.path === 'no-plan' ? 'No active plan' : state.approved ? 'Base 02' : 'Base 01';
const press = () => (state.units === 'metric' ? '11.3 kg' : '25 lb');
const mass = (lb) =>
  state.units === 'metric' ? `${(lb * 0.45359237).toFixed(1)} kg` : `${Number(lb.toFixed(1))} lb`;
const force = () => (state.units === 'metric' ? '66.7–155.7 N' : '15–35 lbf');
const water = () =>
  state.units === 'metric'
    ? `${state.water.toLocaleString('en-US')} ml`
    : `${(state.water / 29.5735295625).toFixed(1)} fl oz`;
const weight = () =>
  state.units === 'metric'
    ? `${state.weight.toFixed(1)} kg`
    : `${(state.weight / 0.45359237).toFixed(1)} lb`;
const foodMass = (grams) => `${grams} g`;
const weekday = () =>
  state.approved ? 'Tuesday, Dec 8' : state.path === 'rest' ? 'Sunday, Dec 6' : 'Monday, Dec 7';
const total = (sets) =>
  ['p1', 'p2', 'p3', 'b1', 'b2', 'b3'].filter((key) => sets[key] !== '').length;
const pressTotal = (sets) => ['p1', 'p2', 'p3'].filter((key) => sets[key] !== '').length;
const num = (value) => (value === '' ? '' : Number(value));
const button = (action, label, primary = false, extra = '') =>
  `<button type="button" class="action${primary ? ' primary' : ''}" data-action="${action}" ${extra}>${label}</button>`;
const submit = (label) => `<button type="submit" class="action primary">${label}</button>`;
const actions = (...items) => `<div class="actions">${items.join('')}</div>`;
const card = (title, contents, { label = '', feature = false } = {}) =>
  `<section class="card${feature ? ' feature' : ''}">${label ? `<p class="eyebrow">${label}</p>` : ''}<h2>${title}</h2>${contents}</section>`;
const board = (main, side) =>
  `<div class="board"><div class="stack">${main}</div><div class="stack">${side}</div></div>`;
const head = (label, title, description, badge = '', warn = false) =>
  `<header class="page-head"><span class="eyebrow">${label}</span><h1 id="screen-title" tabindex="-1">${title}</h1>${description ? `<p>${description}</p>` : ''}${badge ? `<span class="tag${warn ? ' warn' : ''}">${badge}</span>` : ''}</header>`;
const rows = (...items) =>
  `<dl class="rows">${items.map(([label, value]) => `<div class="row"><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
const issue = () => (state.issue ? `<p class="error" role="alert">${state.issue}</p>` : '');
const bar = (filled) => `<i class="meter" style="--filled:${filled}%" aria-hidden="true"></i>`;
const stepNames = ['Context', 'Schedule', 'Diff &amp; why', 'Approval', 'Session', 'Evidence'];
const steps = (current) =>
  `<ol class="steps" aria-label="Coach loop">${stepNames.map((name, i) => `<li${i === current ? ' aria-current="step"' : ''}>0${i + 1} ${name}</li>`).join('')}</ol>`;
const icons = {
  brand: 'M4 6h16M4 12h11M4 18h7M16 3v18',
  today: 'M4 3h16v18H4zM8 8h8m-8 4h8m-8 4h5',
  workouts: 'M3 9v6m3-8v10m12-10v10m3-8v6M6 12h12',
  plans: 'M3 5h18v15H3zM7 3v4m10-4v4M3 10h18m-14 5h4',
  checkin: 'M4 4h16v12h-8l-5 4v-4H4zM8 9h8m-8 3h5',
  progress: 'M4 4v16h16M7 15l4-4 3 2 5-7',
  recipes: 'M5 3h14v18H5zm3 5h8m-8 4h8m-8 4h4',
  settings: 'M3 6h18M3 12h18M3 18h18M8 3v6m8 0v6m-5 0v6',
  log: 'M12 4v16M4 12h16',
  body: 'M5 6h14l2 14H3zM9 10a3 3 0 0 1 6 0m-3 3 1-4',
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
const webNav = [
  ['today', 'Today'],
  ['workouts', 'Workouts'],
  ['plans', 'Plans'],
  ['checkin', 'Check-in'],
  ['progress', 'Progress'],
  ['recipes', 'Recipes'],
  ['settings', 'Data / settings'],
];
const phoneNav = [
  ['today', 'Today'],
  ['log', 'Log'],
  ['body', 'Body'],
  ['plans', 'Plan'],
];
function sectionKey(lp) {
  const s = state.screen;
  if (lp) {
    if (['log', 'food', 'recipes'].includes(s)) return 'log';
    if (['body', 'water', 'weight', 'progress'].includes(s)) return 'body';
    if (
      [
        'workouts',
        'plans',
        'checkin',
        'schedule',
        'diff',
        'session',
        'logger',
        'recovery',
        'saved',
        'evidence',
        'revision',
      ].includes(s)
    )
      return 'plans';
    return s;
  }
  if (['session', 'logger', 'recovery', 'saved'].includes(s)) return 'workouts';
  if (['schedule', 'diff', 'revision'].includes(s)) return 'checkin';
  if (s === 'evidence') return 'progress';
  if (['log', 'food', 'body', 'water', 'weight'].includes(s)) return 'today';
  return s;
}
function nav(lp) {
  return `<nav class="${lp ? 'nav-lp' : 'nav-web'}" aria-label="${lp ? 'Light Phone sections' : 'Main navigation'}">${lp ? '' : '<span class="label">Workspace</span>'}${(lp ? phoneNav : webNav).map(([key, text]) => `<button type="button" data-action="go-${key}" ${key === sectionKey(lp) ? 'aria-current="page"' : ''}>${icon(key)}<span>${text}</span></button>`).join('')}</nav>`;
}
function mealEntries() {
  const entries = [
    ['Sample food', state.food],
    ['Chicken & farro bowl', state.recipeGrams],
  ].filter(([, grams]) => grams);
  return entries.length
    ? rows(...entries.map(([name, grams]) => [name, foodMass(grams)]))
    : '<p>No additional food entries for this sample day.</p>';
}
function knownNutrition() {
  const foodServings = state.food / 151;
  const recipeServings = state.recipeGrams / 151;
  const cals = 1420 + Math.round(185 * foodServings + 240 * recipeServings);
  const protein = 92 + Math.round(13 * foodServings + 18 * recipeServings);
  const carbs = 142 + Math.round(27 * foodServings + 26 * recipeServings);
  const fiber = 17 + Math.round(4 * foodServings + 5 * recipeServings);
  const source =
    state.path === 'no-plan'
      ? 'Goals from settings; no active plan.'
      : 'Logged against the sample daily target.';
  return card(
    'Nutrition today',
    `<p>${source}</p><ul class="rows"><li class="row"><span>Calories</span><strong>${cals.toLocaleString('en-US')} / 2,200 kcal</strong></li></ul>${bar(Math.min(100, (100 * cals) / 2200))}${rows(['Protein', `${protein} / 150 g`], ['Total carbs', `${carbs} g`], ['Fiber', `${fiber} g`], ['Net carbs', `≈ ${carbs - fiber} g`])}<details class="details"><summary>Why net carbs are provisional</summary><p>Total carbs minus fiber and reported sugar alcohols included in total carbs. One snack did not report sugar alcohols; missing is not zero.</p></details>${actions(button('go-food', 'Log food'))}`,
    { label: 'Target line' },
  );
}
function nextWorkout(inSchedule = false) {
  if (state.pending || state.paused)
    return card(
      'Upper A on this device',
      `<p>${state.pending ? 'Saved locally · Not synced. Your workout is not in Progress yet.' : 'Unfinished fields kept on this device. No session saved yet.'}</p>${actions(button('go-recovery', 'Recover workout', true))}`,
      { label: 'Needs attention', feature: true },
    );
  if (state.saved)
    return card(
      'Upper A logged',
      `<p>${state.saved.partial ? 'Partial session' : 'Completed session'} · ${state.saved.date} · ${total(state.saved.sets)}/6 sets recorded.</p>${actions(button('go-saved', 'Open saved workout', true))}`,
      { label: 'Workout', feature: true },
    );
  if (!state.approved && state.path === 'rest')
    return card(
      'Rest day',
      `<p>No workout prescribed today. Upper A is still scheduled for Monday.</p>${actions(inSchedule ? button('go-session', 'Open Monday prescription', true) : button('go-workouts', 'See workout schedule', true))}`,
      { label: 'Workout', feature: true },
    );
  if (!state.approved && state.path === 'skipped')
    return card(
      'Upper A was skipped',
      `<p>Monday, Dec 7 · Marked skipped. No workout or missed set is counted as recorded.</p>${actions(inSchedule ? button('go-progress', 'See recording status', true) : button('go-workouts', 'Open workout schedule', true), button('go-checkin', 'Review schedule with Coach'))}`,
      { label: 'Workout', feature: true },
    );
  if (state.path === 'no-plan')
    return card(
      'No workout planned',
      `<p>No active plan or prescription. You can still log food, water and weight.</p>${actions(button('go-plans', 'Open plans', true))}`,
      { label: 'Workout', feature: true },
    );
  return card(
    'Upper A',
    `<p><strong>${state.approved ? 'Tuesday, Dec 8' : 'Monday, Dec 7'} · ${active()}</strong></p>${state.surface === 'lp3' && !inSchedule ? '' : rows(['Band row', `3 × 12 <small>${force()} estimate — from band specs</small>`], ['Dumbbell press', `3 × 8 <small>${press()} per dumbbell</small>`])}${actions(button('go-session', 'Open prescribed session', true))}`,
    { label: 'Next workout', feature: true },
  );
}
function today() {
  return (
    head('Daily overview', 'Today', weekday(), active()) +
    board(
      nextWorkout() + knownNutrition() + card('Meal log', mealEntries()),
      card(
        'Check-in with Coach',
        `<p>${state.saved ? 'Your recorded session is ready to review.' : state.approved ? 'Base 02 is approved. The prior plan remains available.' : state.path === 'no-plan' ? 'Begin with context. Suggestions never become active without you.' : 'Review the current block and propose a schedule change.'}</p>${actions(button('go-checkin', 'Open Check-in', !state.approved))}`,
        { label: 'Review' },
      ) +
        card(
          'Daily essentials',
          `${rows(['Water today', water()], ['Latest weigh-in', weight()])}${actions(button('go-water', 'Log water'), button('go-weight', 'Log weight'))}`,
          { label: 'Body' },
        ),
    )
  );
}
function workouts() {
  return (
    head(
      'Training',
      'Workouts',
      'Schedule, prescriptions and actual sessions are kept separate.',
      active(),
    ) +
    board(
      nextWorkout(true),
      card(
        'History',
        `<p><strong>Monday, Nov 23 · Upper A</strong><br>Dumbbell press: 2/3 sets at ${press()}; one set not recorded.</p>${actions(button('go-evidence', 'View workout evidence'))}`,
      ) +
        card(
          'Equipment',
          `<p>Row band · ${force()} estimate — from band specs. Band force is not a dumbbell load, and is not counted in weight PRs.</p>`,
        ),
    )
  );
}
function plans() {
  const none = state.path === 'no-plan';
  const draft = state.revision ? 'Base 03' : state.candidate && !state.approved ? 'Base 02' : '';
  return (
    head(
      'Training & nutrition',
      state.surface === 'lp3' ? 'Plan' : 'Plans',
      'The active prescription and proposals have separate histories.',
    ) +
    board(
      card(
        active(),
        `<p>${none ? 'No prescription is active.' : state.approved ? 'Approved for Tuesday, Dec 8. Upper A moves from Monday to Tuesday; press remains unchanged.' : 'Current block · Upper A scheduled for Monday.'}</p>${actions(button('go-workouts', 'Open Workouts', true), button('go-checkin', 'Open Check-in'))}`,
        { label: none ? 'Empty' : 'Active plan', feature: true },
      ),
      card(
        draft || 'Drafts',
        `<p>${state.revision ? 'Base 03 is a separate revision. Base 02 stays active.' : draft ? 'Base 02 is awaiting your review. Base 01 stays active.' : 'No pending draft. Coach can suggest changes at Check-in.'}</p>${actions(draft ? button(state.revision ? 'go-revision' : 'go-diff', 'Review draft') : button('go-checkin', 'Review with Coach'))}`,
        { label: 'Not active' },
      ) +
        (state.approved
          ? card(
              'Base 01',
              `<p>Previous plan · Monday Upper A · Preserved in history after approval.</p>${actions(button('go-diff', 'View Base 02 receipt'))}`,
              { label: 'Plan history' },
            )
          : '') +
        card(
          'Nutrition targets',
          `<p>${none ? 'Sample goals from settings, not a Coach plan.' : 'Sample daily target: 2,200 kcal and 150 g protein. This proposal changes training schedule only.'}</p>${actions(button('go-today', 'Open Today'))}`,
        ),
    )
  );
}
function checkin() {
  if (state.path === 'no-plan')
    return (
      head('Coach / review', 'Check-in', 'No active plan to revise in this path.') +
      card(
        'Start with context',
        `<p>A starting plan needs a goal, availability and equipment. No prescription or recommendation was inferred from missing data.</p>${actions(button('go-plans', 'Back to plans'), button('go-workouts', 'See workout schedule'))}`,
        { feature: true },
      )
    );
  return (
    steps(0) +
    head(
      'Coach / review',
      'Check-in',
      'Review what Coach can use before proposing changes.',
      active(),
    ) +
    board(
      card(
        'Shared context',
        `${rows(['Goal', 'Keep two training days manageable'], ['Current training day', state.approved ? 'Tuesday' : 'Monday'], ['Equipment', 'Dumbbells + row band'], ['Recent press evidence', '2 of 3 prescribed sets recorded'])}<p>Missing data is not a failed set. Coach will not raise the press load from this evidence.</p>${actions(state.saved && state.approved ? button('go-evidence', 'Review new workout evidence', true) : state.candidate ? button('go-diff', state.approved ? 'Open approval receipt' : 'Review Base 02 draft', true) : button('go-schedule', 'Add missing schedule', true), ...(state.saved && !state.approved ? [button('go-evidence', 'Review new workout evidence')] : []))}`,
        { label: 'What Coach knows', feature: true },
      ),
      card(
        'Availability',
        `<p>${state.schedule ? `<strong>${state.schedule}</strong> is available for Upper A.` : '<strong>Missing:</strong> Which day can replace Monday for Upper A? Coach cannot draft the timing change until you supply availability.'}</p>`,
        { label: state.schedule ? 'User supplied' : 'Input needed' },
      ) +
        card(
          'Your decision',
          '<p>Coach drafts only. The active plan changes only after you explicitly approve the exact revision.</p>',
        ) +
        card(
          'Nutrition review',
          `<p>4 of 7 days recorded. Insufficient data for a target adjustment. The workout outcome does not change nutrition math.</p>${actions(button('go-today', 'Open the diary'))}`,
        ),
    )
  );
}
function schedule() {
  return (
    steps(1) +
    head(
      'Coach / missing context',
      'Confirm availability',
      'Coach needs a day that works before changing the schedule.',
      active(),
    ) +
    board(
      card(
        'When can you do Upper A?',
        `<p>Move the session without adding training days.</p><form class="form" id="schedule-form"><label for="training-day">Available day<select id="training-day" name="day" required><option value="">Choose an available day</option><option value="Tuesday"${state.schedule ? ' selected' : ''}>Tuesday · after work</option></select></label>${actions(submit('Create Base 02 draft'), button('go-checkin', 'Back to context'))}</form>`,
        { feature: true },
      ),
      card(
        'Why ask?',
        '<p>The current plan says Monday, but the next available slot had not been recorded. An assumption here would change the wrong thing.</p>',
      ),
    )
  );
}
function diff() {
  const approved = state.approved;
  return (
    steps(approved || state.confirm ? 3 : 2) +
    head(
      'Coach / review draft',
      approved ? 'Base 02 approved' : 'Review Base 02',
      approved
        ? 'This approval is already recorded. Reopening or retrying does not activate it again.'
        : 'Compare the proposed revision with the active plan.',
      approved ? 'Active · Base 02' : 'Draft · Not active',
    ) +
    issue() +
    board(
      card(
        'Before → proposed',
        `${rows(['Upper A day', '<span class="diff-before">Monday</span> → <span class="diff-after">Tuesday</span>'], ['Dumbbell press', `${press()} → ${press()} <small>No increase</small>`], ['Band row', `Same band, 3 × 12 <small>${force()} estimate — from band specs</small>`], ['Nutrition', 'No change'])}<p><strong>Why:</strong> You confirmed Tuesday. Only two of three recent press sets were recorded; this is not enough evidence to increase the load.</p>`,
        { label: 'Changes from Base 01', feature: true },
      ),
      approved
        ? card(
            'Approval receipt',
            `<p><strong>HF-DEMO-02</strong> · Tuesday, Dec 8 · Base 02 replaces Base 01 as the active prescription. Base 01 and previous actuals remain unchanged.</p><p id="approval-status"></p>${actions(button('go-session', 'Open Tuesday prescription', true), button('replay-approval', 'Retry same approval'), button('go-plans', 'Open plans'))}`,
          )
        : state.pending || state.paused
          ? card(
              'Finish the previous workout first',
              `<p>Recover or sync the Monday record before applying the new schedule. Base 01 is still active.</p>${actions(button('go-recovery', 'Recover workout', true))}`,
            )
          : state.confirm
            ? card(
                'Confirm approval',
                `<p>Approve <strong>Base 02</strong> for Tuesday, Dec 8. This activates the schedule change; it does not modify logged sessions.</p><form class="form" id="approve-form"><label class="confirm"><input type="checkbox" name="understood" required${state.issue ? ' checked' : ''}>I want Base 02 to become active.</label>${actions(submit(state.issue ? 'Retry approval' : 'Approve Base 02'), ...(state.offline ? [button('toggle-connection', 'Simulate reconnect')] : []), button('cancel-approval', 'Cancel'))}</form>`,
              )
            : card(
                'Decision required',
                `<p><strong>Base 01 remains active</strong> until you approve. You can keep it and return to this draft later.</p>${actions(button('confirm-approval', 'Continue to approval', true), button('go-plans', 'Keep Base 01'))}`,
              ),
    )
  );
}
function session() {
  const offday = !state.approved && state.path === 'rest';
  if (state.path === 'no-plan' || (!state.approved && state.path === 'skipped')) return workouts();
  return (
    steps(4) +
    head(
      'Workouts / prescription',
      'Upper A',
      `${state.approved ? 'Tuesday, Dec 8' : 'Monday, Dec 7'} · ${active()} · Prescription, separate from actuals`,
      offday ? 'Upcoming' : 'Prescribed',
    ) +
    board(
      card(
        'Prescribed session',
        `${rows(['Band row', `3 sets × 12 reps <small>Row band · ${force()} estimate — from band specs</small>`], ['Dumbbell press', `3 sets × 8 reps <small>${press()} per dumbbell</small>`])}${actions(offday ? button('go-workouts', 'Back to schedule') : state.saved ? button('go-saved', 'Open saved actual', true) : state.pending || state.paused ? button('go-recovery', 'Recover workout', true) : button('go-logger', 'Log actual workout', true))}`,
        { feature: true },
      ),
      card(
        'Setup, substitutions & progression',
        `<p><strong>Band row:</strong> Anchor the row band at chest height. Keep the same stack and aim for comparable stretch; if you swap bands, log the change as a different setup rather than an equivalent weight.</p><p><strong>Dumbbell press:</strong> Use a flat bench and ${press()} per hand. A dumbbell floor press is an alternate setup; note it separately rather than comparing it directly.</p><p><strong>Progression:</strong> Hold both prescriptions. Record what you performed before Coach proposes another change.</p>`,
      ),
    )
  );
}
const stacks = ['Row band', 'Different band'];
const pressSetups = ['Flat bench', 'Floor press'];
function setupSelect(key, title, options) {
  return `<label for="${key}">${title}<select id="${key}" name="${key}"><option value="">Not recorded</option>${options.map((option) => `<option${state.draftSets[key] === option ? ' selected' : ''}>${option}</option>`).join('')}</select></label>`;
}
function estimateBandWork(sets) {
  const reps = Number(sets.b1) + Number(sets.b2) + Number(sets.b3);
  if (!reps || sets.stack !== stacks[0] || sets.rom === '') return null;
  // Demo band goes from 15 to 35 lbf over 1.5 m of stretch; force caps thereafter.
  const stretch = sets.rom / 1000;
  const ramp = Math.min(stretch, 1.5);
  const effort = ramp * (15 + (10 * ramp) / 1.5) + (stretch - ramp) * 35;
  return Math.round(effort * 4.4482216153 * reps);
}
function exercise(name, prefix, extra, target) {
  const sets = state.draftSets;
  return `<fieldset class="set"><legend>${name}</legend>${extra}<div class="set-fields">${[1, 2, 3].map((i) => `<label for="${prefix}${i}">Set ${i} reps<input type="number" id="${prefix}${i}" name="${prefix}${i}" min="1" max="200" inputmode="numeric" value="${sets[prefix + i]}"></label>`).join('')}</div><p><small>Prescribed reps per set: ${target}</small></p></fieldset>`;
}
function logger() {
  const sets = state.draftSets;
  const load =
    state.units === 'metric' && sets.load !== '' ? (sets.load * 0.45359237).toFixed(2) : sets.load;
  const pressFields = `${setupSelect('pressSetup', 'Actual press setup', pressSetups)}<label for="load">Weight per dumbbell (${state.units === 'metric' ? 'kg' : 'lb'})<input type="number" name="load" id="load" min="0.01" max="1000" step="any" value="${load}"></label>`;
  const bandFields = `<p><strong>Prescribed row band</strong> · ${force()} estimate — from band specs</p>${setupSelect('stack', 'Actual band', stacks)}<label for="rom">Stretch range (mm)<input type="number" name="rom" id="rom" min="1" max="3000" value="${sets.rom}"></label>`;
  return (
    steps(4) +
    head(
      'Workouts / actual',
      'Log Upper A',
      'Enter reps performed. Leave any unrecorded set blank.',
      state.offline ? 'Offline' : 'In progress',
      state.offline,
    ) +
    issue() +
    board(
      card(
        'Actual sets',
        `<form class="form" id="workout-form">${exercise('Band row', 'b', bandFields, 12)}${exercise('Dumbbell press', 'p', pressFields, 8)}<p id="set-count" aria-live="polite">${total(sets)} of 6 sets entered</p>${state.finishPartial && !state.issue ? '<p><strong>Save as partial?</strong> Missing sets will not count as completed.</p>' : ''}${actions(submit(state.issue && total(sets) ? 'Retry workout save' : state.finishPartial ? 'Confirm partial save' : 'Save workout'), button('pause-logging', 'Leave and recover later'))}</form>`,
        { feature: true },
      ),
      card(
        'Demo set entries',
        `<p>Use these shortcuts or type your own actual reps.</p>${actions(button('enter-press', 'Enter 2 press sets'), button('enter-band', 'Enter 3 band sets'), button('enter-all', 'Enter all 6 sets'))}`,
      ) +
        card(
          'Connection & recovery',
          `<p>${state.offline ? 'Save writes a local copy. It is not a synced workout until you reconnect and sync.' : 'Unfinished inputs stay on this device for this walkthrough. You can leave without saving it to your history.'}</p>${actions(button('toggle-connection', state.offline ? 'Simulate reconnect' : 'Simulate offline'))}`,
        ),
    )
  );
}
function recovery() {
  const pending = !!state.pending;
  return (
    steps(4) +
    head(
      'Workouts / recovery',
      'Recover Upper A',
      pending
        ? 'This local save has not reached workout history.'
        : 'Resume unfinished fields. No workout has been added to history.',
      pending ? 'Saved locally · Not synced' : 'Unfinished',
      true,
    ) +
    board(
      card(
        pending ? 'Pending workout' : 'On this device',
        `<p>${total(pending ? state.pending.sets : state.draftSets)}/6 sets entered. Prescribed and actual sets remain separate.</p>${actions(pending ? (state.offline ? button('toggle-connection', 'Simulate reconnect', true) : button('sync-session', 'Sync saved workout', true)) : button('go-logger', 'Resume workout', true), button('go-today', 'Back to Today'))}`,
        { feature: true },
      ),
      card(
        'Workout history',
        `<p>${pending ? 'Until sync succeeds, this workout stays out of Progress. Reopening this screen does not duplicate the save.' : 'Resume and save when ready. Nothing has been marked complete.'}</p>${actions(button('go-progress', 'Open Progress'))}`,
      ),
    )
  );
}
function setRows(sets, prefix) {
  return [1, 2, 3].map((i) => [
    `Set ${i}`,
    sets[prefix + i] === '' ? 'Not recorded' : `${sets[prefix + i]} reps`,
  ]);
}
function saved() {
  const log = state.saved;
  const { sets } = log;
  const bandCount = total(sets) - pressTotal(sets);
  const bandDetails = bandCount
    ? `${sets.stack || 'Band not recorded'} · ${sets.rom ? `${sets.rom} mm stretch` : 'Stretch range not recorded'}${log.bandJ === null ? ' · Work not estimated; requires known band specs and stretch' : ` · ≈ ${log.bandJ} J estimated work from band specs`}`
    : 'No band sets recorded';
  return (
    steps(5) +
    head(
      'Workouts / saved actual',
      'Upper A saved',
      `${log.date} · ${log.plan} prescription · Receipt HF-UPPER-A`,
      log.partial ? 'Partial · Synced' : 'Complete · Synced',
    ) +
    board(
      card(
        'Actual dumbbell press',
        `<p>${pressTotal(sets)}/3 sets recorded${pressTotal(sets) ? ` · ${sets.pressSetup || 'Setup not recorded'} · ${sets.load !== '' ? `${mass(sets.load)} per dumbbell` : 'Weight not recorded'}` : ''}.</p>${rows(...setRows(sets, 'p'))}${actions(button('go-evidence', 'Review saved evidence', true), button('go-session', 'Compare with prescription'))}`,
        { feature: true },
      ),
      card(
        'Actual band row',
        `<p>${bandDetails}. Band work is separate from weight-load progress.</p>${rows(...setRows(sets, 'b'))}`,
      ),
    )
  );
}
function progress(evidence = false) {
  const log = state.saved;
  const rate = state.units === 'metric' ? '−0.5 kg/week' : '−1.1 lb/week';
  const describe = (record) =>
    `<p><strong>${record.date} · Upper A</strong><br>${total(record.sets)}/6 sets recorded · ${record.partial ? 'Partial' : 'Complete'}. Press ${pressTotal(record.sets)}/3; ${record.sets.load === '' ? 'no actual load recorded' : `actual load ${mass(record.sets.load)}`}.</p>`;
  const next = evidence
    ? log && state.approved
      ? [
          button(
            state.revision ? 'go-revision' : 'create-revision',
            state.revision ? 'Open revised draft' : 'Draft a revision',
            true,
          ),
        ]
      : [button('go-checkin', 'Open Check-in')]
    : [button('go-evidence', 'Review Coach evidence', true)];
  return (
    (evidence ? steps(5) : '') +
    head(
      evidence ? 'Progress / evidence' : 'Trends & history',
      evidence ? 'Coach evidence' : 'Progress',
      evidence
        ? 'What was recorded, what is missing, and what to do next.'
        : 'See actuals, coverage and the latest body measurements.',
    ) +
    board(
      card(
        'Training evidence',
        `<p><strong>Monday, Nov 23 · Upper A</strong><br>Press at ${press()}: 2/3 sets recorded. The third was not recorded, not a failed set.</p>${state.earlier ? describe(state.earlier) : ''}${log ? describe(log) : state.pending ? '<p>Today’s workout is saved locally and does not appear here until synced.</p>' : state.path === 'skipped' ? '<p>Monday, Dec 7 was marked skipped. No completed sets were inferred.</p>' : '<p>No new saved session in this path.</p>'}${actions(log ? button('go-saved', 'Open saved actual') : button('go-workouts', 'Open workouts'), ...next)}`,
        { feature: true },
      ),
      card(
        'Body summary',
        `${rows(['Latest weigh-in', weight()], ['Weight trend', rate], ['Water today', water()])}${actions(button('go-weight', 'Log weight'), button('go-water', 'Log water'))}`,
      ) +
        card(
          'Band evidence',
          `<p>Band row uses band identity, stretch and reps, not weight PRs. Force range ${force()} is an estimate — from band specs.</p>`,
        ),
    )
  );
}
function revision() {
  return (
    steps(5) +
    head(
      'Coach / new revision',
      'Review Base 03',
      `${active()} stays active. No actuals are overwritten.`,
      'Draft · Not active',
    ) +
    board(
      card(
        'What this draft changes',
        `${rows(['Schedule', 'Keep the approved training day'], ['Press load', `Keep ${press()} in the prescription`], ['Follow-up', state.saved.partial ? 'Ask whether any unrecorded sets were performed' : 'Look for repeatability across another session'])}<p>New information prompted a new draft, not an edit to the approved plan. The logged workout and Base 02 approval receipt stay intact.</p>${actions(button('go-plans', 'Back to plans', true), button('go-saved', 'View unchanged actual'), button('go-diff', 'View original approval receipt'))}`,
        { label: 'Separate revision', feature: true },
      ),
      card(
        'Evidence used',
        `<p>${state.saved.date} · ${total(state.saved.sets)}/6 sets entered, ${pressTotal(state.saved.sets)}/3 press sets. Keep observing before proposing a load increase. This revision is not submitted for approval.</p>`,
      ),
    )
  );
}
function logHome() {
  return (
    head('Daily capture', 'Log', 'Add a measurement or a food entry.') +
    board(
      card(
        'Meals',
        '<p>Keep the amount in grams, even when display units are Imperial.</p>' +
          mealEntries() +
          actions(button('go-food', 'Log food', true), button('go-recipes', 'Browse recipes')),
        { feature: true },
      ),
      card(
        'Body measurements',
        actions(button('go-water', 'Log water'), button('go-weight', 'Log weight')),
      ) +
        card(
          'Workouts',
          '<p>Log against a prescription from the workout schedule.</p>' +
            actions(button('go-workouts', 'Open Workouts')),
        ),
    )
  );
}
function body() {
  return (
    head('Measurements', 'Body', 'Record weight and water; see the latest measurements together.') +
    board(
      card(
        'Today’s body summary',
        rows(['Weight', weight()], ['Water', water()]) +
          actions(button('go-weight', 'Log weight', true), button('go-water', 'Log water')),
        { feature: true },
      ),
      card(
        'Progress',
        '<p>Body measurements and training actuals are different series.</p>' +
          actions(button('go-progress', 'Open Progress')),
      ),
    )
  );
}
function weightLog() {
  const unit = state.units === 'metric' ? 'kg' : 'lb';
  return (
    head('Body / capture', 'Log weight', 'Enter a weigh-in in your display unit.') +
    card(
      'Weigh-in',
      `<p>Latest: <strong>${weight()}</strong>.</p><form id="weight-form" class="form"><label for="weight-value">Weight (${unit})<input name="weight" id="weight-value" type="number" min="1" max="1500" step="0.1" inputmode="decimal" required></label>${actions(submit('Save weigh-in'), button('go-body', 'Back to Body'))}</form>`,
      { feature: true },
    )
  );
}
function waterLog() {
  return (
    head(
      'Body / capture',
      'Log water',
      'Use milliliters for logging. The summary follows your preference.',
    ) +
    card(
      'Water today',
      `<p>Logged: <strong>${water()}</strong>${state.units === 'imperial' ? ` (${state.water.toLocaleString('en-US')} ml)` : ''}.</p><form class="form" id="water-form"><label for="water-value">Add water (ml)<input id="water-value" name="water" type="number" min="1" max="5000" value="250" inputmode="numeric" required></label>${actions(submit('Log water'), button('go-body', 'Back to Body'))}</form>`,
      { feature: true },
    )
  );
}
function recipes() {
  return (
    head('Food / library', 'Recipes', 'Use a saved recipe as the basis for a weighed log entry.') +
    board(
      card(
        'Chicken & farro bowl',
        `<p>Sample recipe · 604 g cooked batch. A quarter batch is <strong>${foodMass(151)}</strong>.</p>${actions(button('recipe-to-food', 'Log a recipe portion', true))}`,
        { label: 'Saved recipe', feature: true },
      ),
      card(
        'Measured portions',
        '<p>The cooked batch weight and diary portion stay in grams. A serving is a shortcut, not a replacement for the weighed amount.</p>' +
          actions(button('go-food', 'Open food log')),
      ),
    )
  );
}
function food() {
  const entry = state.recipe ? state.recipeGrams : state.food;
  const title = state.recipe ? 'Chicken & farro bowl' : 'Sample food';
  return (
    head('Food / capture', 'Log food', 'Use a known portion or enter the exact weighed amount.') +
    board(
      card(
        title,
        `<p>Selected source: ${state.recipe ? 'Saved recipe' : 'Sample food entry'}. A serving is <strong>${foodMass(151)}</strong>.</p><form class="form" id="food-form"><label for="food-grams">Food amount (g)<input type="number" id="food-grams" name="grams" min="1" max="5000" value="${entry || 151}" inputmode="numeric" required></label>${actions(button('use-portion', 'Use 1 serving · 151 g'), submit(entry ? 'Update entry' : 'Save entry'))}</form>`,
        { feature: true },
      ),
      card(
        'Food diary',
        `${mealEntries()}${actions(button('go-today', 'View Today nutrition'), button('go-recipes', 'Open Recipes'))}`,
      ),
    )
  );
}
function settings() {
  const lp = state.surface === 'lp3';
  return (
    head(
      'Preferences & data',
      lp ? 'Server / preferences' : 'Data / settings',
      'One display preference follows you across all three previews.',
    ) +
    board(
      card(
        'Display units',
        `<p>Change the readouts, not underlying measurements. Food inputs stay in grams and water inputs stay in ml.</p>${actions(button('imperial', 'Imperial', false, `aria-pressed="${state.units === 'imperial'}"`), button('metric', 'Metric', false, `aria-pressed="${state.units === 'metric'}"`))}${rows(['Prescribed press', press()], ['Estimated band force', `${force()} <small>Estimate — from band specs</small>`], ['Stretch / band work units', 'mm / J in both modes'], ['Weight', weight()], ['Water', water()], ['Food portion', foodMass(151)])}${actions(button('go-food', 'Check the grams field'), button('go-body', 'Open Body'))}`,
        { feature: true },
      ),
      card(
        'Connection',
        `<p><strong>${state.offline ? 'Offline (simulated)' : 'Connected (simulated)'}</strong>. This prototype never contacts a server.</p>${actions(button('toggle-connection', state.offline ? 'Simulate reconnect' : 'Simulate offline'), ...(state.pending ? [button('go-recovery', 'Recover workout')] : []))}`,
      ) +
        card(
          'Your data',
          '<p>Workout records, plan versions and daily measurements in this walkthrough are synthetic.</p>' +
            actions(
              button('go-progress', 'See recorded data'),
              button('go-plans', 'See plan history'),
            ),
        ),
    )
  );
}

const views = {
  today,
  workouts,
  plans,
  checkin,
  schedule,
  diff,
  session,
  logger,
  recovery,
  saved,
  evidence: () => progress(true),
  progress,
  revision,
  log: logHome,
  body,
  water: waterLog,
  weight: weightLog,
  recipes,
  food,
  settings,
};
let renderedScreen;
let renderedSurface;
function render() {
  const { surface, path, screen } = state;
  const lp = surface === 'lp3';
  const oldFocus = app.contains(document.activeElement) ? document.activeElement : null;
  const previousScroll =
    screen === renderedScreen && surface === renderedSurface ? $('.main')?.scrollTop : 0;
  stage.dataset.surface = surface;
  pathMenu.value = path;
  $('#surface-caption').textContent = surfaces[surface];
  for (const control of $$('button[data-surface]')) {
    control.setAttribute('aria-pressed', control.dataset.surface === surface);
  }
  const top = lp
    ? `<header class="mast lp-mast"><span class="brand">HEALTHFORGE</span><button type="button" data-action="go-settings" aria-label="Server and preferences">${icon('settings')} ${state.offline ? 'Offline' : 'Server'}</button></header>`
    : `<header class="mast"><span class="brand">${icon('brand')} HealthForge</span><span class="mast-status">${state.offline ? 'Offline preview' : 'Preview workspace'} · Sample data</span></header>`;
  const content = `<main id="main" class="main" tabindex="0">${views[screen]()}</main>`;
  app.innerHTML = lp
    ? top + content + nav(true)
    : top + `<div class="shell">${nav(false)}${content}</div>`;
  $('.main').scrollTop = previousScroll || 0;
  if (oldFocus && renderedScreen === screen && renderedSurface === surface) {
    const replacement = oldFocus.id
      ? document.getElementById(oldFocus.id)
      : oldFocus.dataset.action
        ? $(`[data-action="${oldFocus.dataset.action}"]`, app)
        : oldFocus.type === 'submit'
          ? $('button[type="submit"]', app)
          : null;
    (replacement || $('#screen-title')).focus({ preventScroll: true });
  }
  renderedScreen = screen;
  renderedSurface = surface;
  persist();
}
function announce(message) {
  $('#announcement').textContent = message;
}
function go(screen, message = '') {
  state.screen = screen;
  state.issue = '';
  render();
  $('.main').scrollTop = 0;
  $('#screen-title').focus({ preventScroll: true });
  announce(message);
}
function restart() {
  const surface = state.surface;
  state = seed(pathMenu.value);
  state.surface = surface;
  render();
  $('.main').scrollTop = 0;
  announce(`${pathMenu.selectedOptions[0].textContent} restarted.`);
}
function setSurface(surface) {
  state.surface = surface;
  render();
  announce(surfaces[surface]);
}
function saveWorkout() {
  const count = total(state.draftSets);
  if (!count) {
    state.issue = 'Enter at least one actual set or leave and recover this draft later.';
  } else if (count < 6 && !state.finishPartial) {
    state.issue = '';
    state.finishPartial = true;
  } else if (state.failSave) {
    state.failSave = false;
    state.issue = 'Could not save the workout. Your entries are still here. Retry when ready.';
  } else {
    const record = {
      date: weekday(),
      plan: active(),
      partial: count < 6,
      sets: { ...state.draftSets },
      bandJ: estimateBandWork(state.draftSets),
    };
    state.finishPartial = false;
    state.paused = false;
    if (state.offline) {
      state.pending = record;
      go('recovery', 'Workout saved locally. Reconnect to sync.');
    } else {
      state.saved = record;
      go('saved', 'Workout saved.');
    }
    return;
  }
  render();
  if (state.issue) announce(state.issue);
  else announce('Confirm partial save. Missing sets will not count as completed.');
}

$('.workbench-controls').addEventListener('click', (event) => {
  const surface = event.target.closest('button[data-surface]')?.dataset.surface;
  if (surface) setSurface(surface);
  else if (event.target.id === 'reset-demo') restart();
});
pathMenu.addEventListener('change', restart);
app.addEventListener('click', (event) => {
  const action = event.target.closest('button[data-action]')?.dataset.action;
  if (!action) return;
  if (action.startsWith('go-')) {
    const screen = action.slice(3);
    if (screen === 'food') state.recipe = false;
    go(screen === 'logger' && state.pending ? 'recovery' : screen);
    return;
  }
  switch (action) {
    case 'confirm-approval':
      state.confirm = true;
      render();
      $('input[name="understood"]').focus();
      break;
    case 'cancel-approval':
      state.confirm = false;
      go('diff', 'Approval canceled. Base 01 remains active.');
      $('[data-action="confirm-approval"]', app).focus();
      break;
    case 'replay-approval':
      announce('Already approved · Same receipt HF-DEMO-02. No changes applied.');
      $('#approval-status').textContent =
        'Already approved · Same receipt HF-DEMO-02. No changes applied.';
      break;
    case 'enter-press':
    case 'enter-band':
    case 'enter-all':
      if (action !== 'enter-band')
        Object.assign(state.draftSets, { p1: 8, p2: 8, load: 25, pressSetup: pressSetups[0] });
      if (action !== 'enter-press')
        Object.assign(state.draftSets, { b1: 12, b2: 12, b3: 11, rom: 300, stack: stacks[0] });
      if (action === 'enter-all') state.draftSets.p3 = 8;
      state.issue = '';
      state.finishPartial = false;
      render();
      announce(`${total(state.draftSets)} of 6 sets entered.`);
      break;
    case 'pause-logging':
      state.paused = true;
      go('today', 'Unfinished workout kept. Recover it from Today.');
      break;
    case 'toggle-connection':
      state.offline = !state.offline;
      render();
      announce(
        state.offline ? 'Offline simulation enabled.' : 'Connection restored in the simulation.',
      );
      break;
    case 'sync-session':
      if (state.pending && !state.offline) {
        state.saved = state.pending;
        state.pending = null;
        go('saved', 'Workout synced. One actual session added to history.');
      }
      break;
    case 'create-revision':
      state.revision = true;
      go('revision');
      break;
    case 'metric':
    case 'imperial':
      state.units = action;
      render();
      announce(`${action === 'metric' ? 'Metric' : 'Imperial'} display set for all surfaces.`);
      break;
    case 'recipe-to-food':
      state.recipe = true;
      go('food');
      break;
    case 'use-portion':
      $('#food-grams').value = 151;
      $('#food-grams').focus();
      announce('One serving selected: 151 grams.');
      break;
  }
});
app.addEventListener('input', ({ target }) => {
  if (target.form?.id !== 'workout-form') return;
  let value =
    target.tagName === 'SELECT' ? target.value : target.validity.valid ? num(target.value) : '';
  if (target.name === 'load' && state.units === 'metric' && value !== '') value /= 0.45359237;
  state.draftSets[target.name] = value;
  $('#set-count').textContent = `${total(state.draftSets)} of 6 sets entered`;
  persist();
});
app.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  const values = new FormData(form);
  switch (form.id) {
    case 'schedule-form':
      state.schedule = values.get('day');
      state.candidate = true;
      go('diff', 'Base 02 is a draft. Base 01 is still active.');
      break;
    case 'approve-form':
      if (state.offline || state.failApproval) {
        if (!state.offline) state.failApproval = false;
        state.issue = state.offline
          ? 'Approval needs a connection. Base 01 remains active.'
          : 'Approval could not be saved. Base 01 remains active. Retry to apply this same decision.';
        render();
        announce(state.issue);
      } else {
        if (state.saved) {
          state.earlier = state.saved;
          state.saved = null;
        }
        state.draftSets = blankSets();
        state.approved = true;
        state.confirm = false;
        go('diff', 'Base 02 approved. Receipt HF-DEMO-02.');
      }
      break;
    case 'workout-form':
      saveWorkout();
      break;
    case 'food-form': {
      const grams = Number(values.get('grams'));
      if (state.recipe) state.recipeGrams = grams;
      else state.food = grams;
      go('today', `Entry saved: ${grams} grams.`);
      break;
    }
    case 'water-form':
      state.water += Number(values.get('water'));
      go('body', 'Water entry saved.');
      break;
    case 'weight-form':
      state.weight = Number(values.get('weight')) * (state.units === 'metric' ? 1 : 0.45359237);
      go('body', 'Weigh-in saved.');
      break;
  }
});
render();
