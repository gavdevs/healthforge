import type {
  EquipmentForceView,
  EquipmentUsageView,
  EquipmentView,
  WorkoutLogView,
} from '@healthforge/shared/schemas';
import { formatNumber } from '@healthforge/shared/utils';
import { useState } from 'react';
import {
  inchesLabel,
  inchesToMm,
  lbfToNewtons,
  mmNote,
  newtonNote,
  newtonsToLbf,
  specLbfRangeLabel,
} from '../../lib/imperial';
import { trpc } from '../../lib/trpc';
import { durationLabel } from '../../lib/workoutHistory';
import { DTable } from './DTable';

interface BandForm {
  label: string;
  minLbf: string;
  maxLbf: string;
  restIn: string;
  maxIn: string;
}

const EMPTY_FORM: BandForm = { label: '', minLbf: '', maxLbf: '', restIn: '', maxIn: '' };

const BAND_COLOURS: Record<string, string> = {
  orange: 'orange',
  yellow: 'yellow',
  white: 'white',
  'light green': 'light-green',
  'heavy green': 'heavy-green',
  blue: 'blue',
  black: 'black',
};

function swatchColour(label: string): string {
  const key = label.toLowerCase().replace(' 38 in band', '').trim();
  return BAND_COLOURS[key] ?? 'white';
}

/** How each stored λ_lo basis reads on screen — never as a rig measurement. */
const LAMBDA_LO_BASIS_LABEL: Record<NonNullable<EquipmentForceView['lambdaLoBasis']>, string> = {
  ratio_half_force: 'ratio-derived, not rig-measured',
  rig_geometry: 'rig-measured',
};

/**
 * The model's own numbers on a band row: the modelled range it computes, the
 * calibrated C, the λ window, and how λ_lo was arrived at —
 * `est. 20–40 lbf · C 13.85 lbf · λ 1.765–3.0 · λ_lo ratio-derived, not rig-measured`.
 *
 * The printed rating stays in the same cell above it: the rating is what the
 * band's label says, this line is what the curve computes from it. A band with
 * no published rating reports that gap instead of a number.
 */
function forceModelLabel(view: EquipmentForceView | null): string {
  if (view === null || view.forceRangeLbf === null) {
    return 'no published rating — no force model';
  }
  const parts = [
    `est. ${formatNumber(view.forceRangeLbf.minLbf, 0)}–${formatNumber(view.forceRangeLbf.maxLbf, 0)} lbf`,
  ];
  if (view.stiffnessLbf != null) parts.push(`C ${formatNumber(view.stiffnessLbf, 2)} lbf`);
  if (view.lambdaLo != null && view.lambdaHi != null) {
    parts.push(`λ ${view.lambdaLo.toFixed(3)}–${view.lambdaHi.toFixed(1)}`);
  }
  if (view.lambdaLoBasis != null) {
    parts.push(`λ_lo ${LAMBDA_LO_BASIS_LABEL[view.lambdaLoBasis]}`);
  }
  return parts.join(' · ');
}

/**
 * USED BY, keyed by equipment id. The server does the walking (it reads every
 * logged set entry that carries the row, once per set, across every log), so
 * the number here cannot clip at the history page's page size and cannot be
 * confused with a plan's prescription.
 */
function usageCounts(usage: readonly EquipmentUsageView[]): Map<number, number> {
  return new Map(usage.map((row) => [row.equipmentId, row.sets] as const));
}

/** How many sets recorded at least one spacer — the only spacer fact the server keeps. */
function spacerSets(logs: readonly WorkoutLogView[]): number {
  let count = 0;
  for (const log of logs) {
    for (const exercise of log.exercises) {
      for (const set of exercise.sets) {
        if ((set.equipment?.stack ?? []).some((band) => (band.spacers ?? 0) > 0)) count += 1;
      }
    }
  }
  return count;
}

function validate(form: BandForm): Record<string, string> {
  const errors: Record<string, string> = {};
  const min = Number(form.minLbf);
  const max = Number(form.maxLbf);
  const rest = Number(form.restIn);
  const stretch = Number(form.maxIn);
  if (form.label.trim() === '') errors.label = 'A band needs a label — the colour on the band.';
  if (!Number.isFinite(min) || min <= 0) errors.minLbf = 'Min force must be a number above zero.';
  if (!Number.isFinite(max) || max <= 0) errors.maxLbf = 'Max force must be a number above zero.';
  if (Number.isFinite(min) && Number.isFinite(max) && max <= min) {
    errors.maxLbf = `Max force must be above min force — ${formatNumber(max, 1)} lbf is not above ${formatNumber(min, 1)} lbf.`;
  }
  if (!Number.isFinite(rest) || rest <= 0)
    errors.restIn = 'Rest length must be a number above zero.';
  if (!Number.isFinite(stretch) || stretch <= 0) {
    errors.maxIn = 'Max stretch must be a number above zero.';
  }
  if (Number.isFinite(rest) && Number.isFinite(stretch) && stretch <= rest) {
    errors.maxIn = `Max stretch must be above rest length — ${formatNumber(stretch, 1)} in is shorter than ${formatNumber(rest, 1)} in.`;
  }
  return errors;
}

/**
 * Equipment (/workouts/equipment), web only: one row per physical item, entry
 * in lbf and inches while the server keeps newtons and millimetres, used-by
 * counts, and the snapshot rule — correcting a rating changes future sets only.
 *
 * No kg or mm in a primary field, and no calibration claim: these are the
 * vendor's printed ratings, not measured force curves.
 */
export function EquipmentPanel(): React.ReactElement {
  const utils = trpc.useUtils();
  const equipmentQuery = trpc.equipment.list.useQuery();
  // the model's own read: range, C, λ window and basis per row
  const forceQuery = trpc.equipment.forceList.useQuery();
  // logged usage per row — counted over every log, by the server
  const usageQuery = trpc.equipment.usage.useQuery();
  const logsQuery = trpc.workouts.logs.useQuery({ limit: 100 });
  const create = trpc.equipment.create.useMutation({
    onSuccess: () => void utils.equipment.list.invalidate(),
  });
  const update = trpc.equipment.update.useMutation({
    onSuccess: () => void utils.equipment.list.invalidate(),
  });

  const [form, setForm] = useState<BandForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const items = equipmentQuery.data ?? [];
  const logs = logsQuery.data ?? [];
  const counts = usageCounts(usageQuery.data ?? []);
  const forceById = new Map((forceQuery.data ?? []).map((row) => [row.equipmentId, row] as const));
  const usedSets = [...counts.values()].reduce((total, sets) => total + sets, 0);
  const bands = items.filter((item) => item.kind === 'band');
  const platforms = items.filter((item) => item.kind === 'platform');
  const ropes = items.filter((item) => item.kind === 'free_weight' || item.kind === 'machine');
  const errors = validate(form);
  const invalid = Object.keys(errors).length > 0;

  const startEdit = (item: EquipmentView): void => {
    setEditingId(item.id);
    setSubmitted(false);
    setForm({
      label: item.label,
      minLbf:
        item.bandSpec !== null && item.bandSpec !== undefined
          ? String(Math.round(newtonsToLbf(item.bandSpec.minForceN) * 10) / 10)
          : '',
      maxLbf:
        item.bandSpec !== null && item.bandSpec !== undefined
          ? String(Math.round(newtonsToLbf(item.bandSpec.maxForceN) * 10) / 10)
          : '',
      restIn:
        item.bandSpec !== null && item.bandSpec !== undefined
          ? String(Math.round((item.bandSpec.restLengthMm / 25.4) * 10) / 10)
          : '',
      maxIn:
        item.bandSpec !== null && item.bandSpec !== undefined
          ? String(Math.round((item.bandSpec.maxElongationMm / 25.4) * 10) / 10)
          : '',
    });
  };

  const submit = (): void => {
    setSubmitted(true);
    if (invalid) return;
    const bandSpec = {
      minForceN: lbfToNewtons(Number(form.minLbf)),
      maxForceN: lbfToNewtons(Number(form.maxLbf)),
      restLengthMm: inchesToMm(Number(form.restIn)),
      maxElongationMm: inchesToMm(Number(form.maxIn)),
    };
    if (editingId === null) {
      create.mutate({ label: form.label.trim(), kind: 'band', bandSpec });
    } else {
      update.mutate({ id: editingId, label: form.label.trim(), bandSpec });
    }
    setForm(EMPTY_FORM);
    setEditingId(null);
    setSubmitted(false);
  };

  const field = (
    key: 'label' | 'minLbf' | 'maxLbf' | 'restIn' | 'maxIn',
    label: string,
    hint: string,
    mode?: 'decimal',
  ): React.ReactElement => (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        className="input"
        value={form[key]}
        inputMode={mode}
        aria-label={label}
        aria-invalid={submitted && errors[key] !== undefined}
        onChange={(event) => setForm({ ...form, [key]: event.target.value })}
      />
      <span className="hint">{hint}</span>
      {submitted && errors[key] !== undefined && (
        <span className="field__error">{errors[key]}</span>
      )}
    </label>
  );

  return (
    <div className="stack">
      <div className="intro">
        <div>
          <p className="intro__eyebrow">Workouts › equipment · web only</p>
          <h1>Equipment</h1>
          <p className="intro__sub">
            You type <strong>lbf</strong> and <strong>inches</strong>; the server keeps newtons and
            millimetres. Ratings are what the band’s label says, not a measurement — the{' '}
            <strong>est.</strong> line is what the force model computes from that rating.
          </p>
        </div>
        <div className="intro__aside">
          <b className="num">{bands.length} bands</b>
          {platforms.length} platforms · {ropes.length} other rows
          <br />
          bands sort by the force that starts the rep
        </div>
      </div>

      <div className="grid grid--split mt-16">
        <div className="stack">
          <section className="panel" aria-labelledby="bands-title">
            <div className="panel__head">
              <h2 className="panel__title" id="bands-title">
                Bands
              </h2>
              <p className="panel__note">one entry per physical band</p>
            </div>
            <DTable
              label="Bands"
              variant="bands"
              head={['Band', 'Force', 'Rest', 'Max stretch', 'Used by', 'Edit']}
              right={[2, 3, 4, 5]}
              rows={bands.map((band) => {
                const printed =
                  band.ratedLbfMin !== null && band.ratedLbfMax !== null
                    ? `${formatNumber(band.ratedLbfMin, 0)}–${formatNumber(band.ratedLbfMax, 0)} lbf`
                    : null;
                const spec =
                  band.bandSpec !== null && band.bandSpec !== undefined
                    ? specLbfRangeLabel(band.bandSpec)
                    : null;
                const model = forceById.get(band.id) ?? null;
                // the entered spec earns a second line only when it is not just the
                // printed rating typed back in
                const sameRange =
                  printed !== null && spec !== null
                    ? printed.replace(/[^0-9–]/g, '') === spec.replace(/[^0-9–]/g, '')
                    : false;
                return {
                  key: String(band.id),
                  cells: [
                    <>
                      <i
                        className="band-swatch"
                        data-colour={swatchColour(band.label)}
                        aria-hidden="true"
                      />
                      {band.label}
                    </>,
                    <>
                      <span className="num">{printed ?? spec ?? 'not rated'}</span>
                      {/* the entered spec is only worth a second line when it is not
                          just the printed rating typed back in */}
                      {printed !== null && spec !== null && !sameRange && (
                        <span className="hint">· entered: {spec}</span>
                      )}
                      {/* the model's own numbers, under the label's rating */}
                      <span className="dtable__sub" data-model={model?.forceModel ?? 'none'}>
                        {forceModelLabel(model)}
                      </span>
                    </>,
                    band.bandSpec ? inchesLabel(band.bandSpec.restLengthMm) : '— not entered',
                    band.bandSpec ? inchesLabel(band.bandSpec.maxElongationMm) : '— not entered',
                    `${counts.get(band.id) ?? 0} sets`,
                    <button
                      key="edit"
                      type="button"
                      className="btn btn--quiet btn--sm"
                      onClick={() => startEdit(band)}
                    >
                      edit
                    </button>,
                  ],
                };
              })}
            />
            {bands.length === 0 && (
              <p className="panel__body hint">No bands yet — add the first one on the right.</p>
            )}
            <p className="panel__foot">
              <span>
                Correcting a rating changes future sets only — logged sets keep the numbers they
                were saved with.
              </span>
              <span className="hint">
                est. is the model’s own range — neo-Hookean v1 calibrated to the printed rating at
                3× rest, no manufacturer force curve, and λ_lo is ratio-derived, not rig-measured.
              </span>
            </p>
          </section>

          <section className="panel" aria-labelledby="plates-title">
            <div className="panel__head">
              <h2 className="panel__title" id="plates-title">
                Plates
              </h2>
              <p className="panel__note">the platform the bar rides on</p>
            </div>
            <DTable
              label="Plates and platforms"
              variant="four"
              head={['Plate', 'Kind', 'Working load', 'Edit']}
              right={[3]}
              rows={platforms.map((plate) => ({
                key: String(plate.id),
                cells: [
                  plate.label,
                  'platform',
                  plate.workingLoadLbf === null ? (
                    <span key="load" className="hint">
                      — not published
                    </span>
                  ) : (
                    `${formatNumber(plate.workingLoadLbf, 0)} lb · height — not measured`
                  ),
                  <span key="ro" className="hint">
                    read-only
                  </span>,
                ],
              }))}
            />
            {platforms.length === 0 && <p className="panel__body hint">No platforms yet.</p>}
            <p className="panel__foot">
              <span>
                Height is optional. A set records which plate was under the bar either way.
              </span>
            </p>
          </section>

          <section className="panel" aria-labelledby="ropes-title">
            <div className="panel__head">
              <h2 className="panel__title" id="ropes-title">
                Ropes
              </h2>
              <p className="panel__note">loop sizes · max 4 per set</p>
            </div>
            <div className="panel__body">
              <p className="hint">
                {ropes.length === 0
                  ? 'No rope rows are stored yet. A rope is recorded on the set as the band’s attachment (handle or foot) rather than as its own inventory row, so there is no nominal loop length to list — adding rope rows is a follow-up card, not a guess made here.'
                  : `${ropes.length} rope row${ropes.length === 1 ? '' : 's'} recorded.`}
              </p>
            </div>
            <p className="panel__foot">
              <span>
                Nominal length is knot-to-tail, not the loaded distance — the range on the set is
                what the maths uses.
              </span>
            </p>
          </section>

          <section className="panel" aria-labelledby="spacers-title">
            <div className="panel__head">
              <h2 className="panel__title" id="spacers-title">
                Spacers
              </h2>
              <p className="panel__note">counted, not measured</p>
            </div>
            <div className="panel__body row row--between">
              <p style={{ fontSize: 14 }}>
                <span className="num">{spacerSets(logs)} sets</span> recorded with at least one
                spacer
              </p>
              <p className="hint" style={{ margin: 0, maxWidth: '40ch' }}>
                The count is stored per band on each set (0–8); the number of spacers in the bag is
                not stored anywhere. Spacers do not change a force rating on their own.
              </p>
            </div>
          </section>
        </div>

        <div className="stack">
          <section className="panel" aria-labelledby="form-title">
            <div className="panel__head">
              <h2 className="panel__title" id="form-title">
                {editingId === null ? 'Add a band' : 'Correct a band'}
              </h2>
              <p className="panel__note">imperial entry · stored canonically</p>
            </div>
            {submitted && invalid && (
              <div className="notice notice--alert" role="alert">
                <span className="notice__mark" />
                <p>
                  <strong>Fix the highlighted fields.</strong> Nothing has been saved yet.
                </p>
              </div>
            )}
            <div className="panel__body stack">
              {field('label', 'Label', 'The colour on the band. Two bands may share a label.')}
              <div className="field-grid field-grid--2">
                {field('minLbf', 'Min force, lbf', 'Force at rest, off the label.', 'decimal')}
                {field('maxLbf', 'Max force, lbf', 'Force at max stretch.', 'decimal')}
              </div>
              <div className="field-grid field-grid--2">
                {field('restIn', 'Rest length, in', 'The band off the peg.', 'decimal')}
                {field('maxIn', 'Max stretch, in', 'Must be longer than rest.', 'decimal')}
              </div>
              <p className="hint">
                You type lbf and inches. Underneath, the server keeps newtons and millimetres once
                {form.minLbf !== '' && Number(form.minLbf) > 0
                  ? ` — min ${formatNumber(Number(form.minLbf), 1)} lbf stores as ${newtonNote(lbfToNewtons(Number(form.minLbf)))}`
                  : ' — a 40 lbf rating stores as 177.9 N'}
                {form.restIn !== '' && Number(form.restIn) > 0
                  ? `, rest ${formatNumber(Number(form.restIn), 1)} in stores as ${mmNote(inchesToMm(Number(form.restIn)))}`
                  : ''}
                — and your entry is never round-tripped through a formatted value.
              </p>
              <div className="row row--tight">
                <button type="button" className="btn btn--primary" onClick={submit}>
                  {editingId === null ? 'Save band' : 'Save correction'}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setForm(EMPTY_FORM);
                    setEditingId(null);
                    setSubmitted(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </section>

          <section className="panel" aria-labelledby="math-title">
            <div className="panel__head">
              <h2 className="panel__title" id="math-title">
                How the numbers are used
              </h2>
              <p className="panel__note">
                <span className="est">estimate — from band specs</span>
              </p>
            </div>
            <div className="panel__body stack">
              <p className="hint">
                P18’s joule figure reads force off a straight line between the two ratings, across
                the set’s range, times reps, times bands in the stack. The <b>est.</b> line is the
                other model: F = C·(λ − 1/λ²), calibrated to the same rating at 3× rest, reported in
                lbf and in·lbf. The two are kept apart on purpose and never added together.
              </p>
              <DTable
                label="What you see and what is stored"
                variant="two"
                head={['You see', 'Stored']}
                rows={[
                  ['band force, lbf', 'newtons'],
                  ['lengths and range, in', 'millimetres'],
                  ['bar and plate mass, lb', 'kilograms'],
                  ['band work, J', 'joules'],
                ].map(([seen, stored]) => ({ key: seen as string, cells: [seen, stored] }))}
              />
              <p className="hint">
                Switching the units setting never rewrites a saved set. A set saved at 40 lbf still
                reads 40 lbf after you correct the band to 42 lbf.
              </p>
            </div>
          </section>

          <section className="panel panel--quiet" aria-labelledby="eq-absent-title">
            <div className="panel__head">
              <h2 className="panel__title" id="eq-absent-title">
                Deliberately absent
              </h2>
              <p className="panel__note">web only</p>
            </div>
            <div className="panel__body">
              <ul className="cues">
                <li>No equipment editing on the phone — it is a two-handed job.</li>
                <li>No kg or mm in the primary fields while imperial is on.</li>
                <li>No calibration claim: these are printed ratings, not measured curves.</li>
              </ul>
            </div>
          </section>
        </div>
      </div>
      <p className="hint">
        {usedSets > 0
          ? `${usedSets} logged sets carry a band — the used-by counts read every log, not the active plan`
          : 'No logged set has carried a band yet — the used-by counts read logged sets, not the plan'}
        {logs[0] !== undefined && durationLabel(logs[0]) !== null
          ? ` · latest ${durationLabel(logs[0])} session`
          : ''}
        .
      </p>
    </div>
  );
}
