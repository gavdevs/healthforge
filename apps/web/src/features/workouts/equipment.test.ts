import { describe, expect, it } from 'vitest';

import { copy } from './copy';
import { draftFor, EQUIPMENT_KINDS, emptyDraft, equipmentRows, toPayload } from './equipment';
import { equipmentForce, equipmentItem } from './fixtures';

/**
 * Equipment's model: one row per owned item, and a form whose entry is imperial
 * and whose storage is not (W7's third acceptance line — imperial primary).
 *
 * Two invariants are worth a test each because they are the ways this screen
 * would lie: printing a force for a band the model never calibrated, and
 * accepting a payload in the wrong unit system.
 */

describe('the rows', () => {
  it('prints the modelled range in pounds-force, labelled as an estimate', () => {
    const rows = equipmentRows([equipmentItem()], [equipmentForce()]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.label).toBe('White');
    expect(rows[0]?.kindWord).toBe('Band');
    expect(rows[0]?.value).toBe('est. 21–36 lbf');
    expect(rows[0]?.rated).toBe(true);
    expect(rows[0]?.meta).toBe('38 in · 0.05 in thick');
  });

  it('says `not rated` rather than inventing a curve', () => {
    const rows = equipmentRows(
      [equipmentItem()],
      [equipmentForce({ forceRangeLbf: null, forceModel: null })],
    );
    expect(rows[0]?.value).toBe(copy.equipmentNotRated);
    expect(rows[0]?.rated).toBe(false);
  });

  it('keeps an item with no force row at all — the owner still owns it', () => {
    const rows = equipmentRows([equipmentItem({ id: 9, label: 'Spare' })], [equipmentForce()]);
    expect(rows.map((row) => row.label)).toEqual(['Spare']);
    expect(rows[0]?.rated).toBe(false);
  });

  it('prints an em dash for an item with no published dimensions', () => {
    const rows = equipmentRows(
      [equipmentItem({ lengthIn: null, thicknessIn: null })],
      [equipmentForce()],
    );
    expect(rows[0]?.meta).toBe('—');
  });

  it('returns nothing until the read lands', () => {
    expect(equipmentRows(undefined, undefined)).toEqual([]);
  });
});

describe('the draft', () => {
  it('opens a stored row in the owner’s units', () => {
    const draft = draftFor(equipmentItem());
    expect(draft.id).toBe(1);
    expect(draft.label).toBe('White');
    expect(draft.kind).toBe('band');
    // 88.96 N = 20 lbf, 177.93 N = 40 lbf; 965.2 mm = 38 in, 2895.6 mm = 114 in
    expect(draft.forceRest).toBe('20');
    expect(draft.forceStretched).toBe('40');
    expect(draft.restLength).toBe('38');
    expect(draft.stretchedLength).toBe('114');
  });

  it('leaves the numbers blank on an item that has no spec', () => {
    const draft = draftFor(equipmentItem({ bandSpec: null }));
    expect(draft.forceRest).toBe('');
    expect(draft.restLength).toBe('');
  });

  it('starts a new item as a blank band', () => {
    const draft = emptyDraft();
    expect(draft.id).toBeNull();
    expect(draft.kind).toBe('band');
    expect(draft.label).toBe('');
  });
});

describe('the payload: lbf and inches in, newtons and millimetres stored', () => {
  it('converts the four measurements exactly once', () => {
    const check = toPayload({
      ...emptyDraft(),
      label: ' Red ',
      forceRest: '20',
      forceStretched: '40',
      restLength: '38',
      stretchedLength: '114',
    });
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.payload.label).toBe('Red');
    expect(check.payload.kind).toBe('band');
    const spec = check.payload.bandSpec;
    expect(spec).not.toBeNull();
    if (spec === null || spec === undefined) return;
    expect(spec.minForceN).toBeCloseTo(88.96, 2);
    expect(spec.maxForceN).toBeCloseTo(177.93, 2);
    expect(spec.restLengthMm).toBeCloseTo(965.2, 1);
    expect(spec.maxElongationMm).toBeCloseTo(2895.6, 1);
  });

  it('sends an id only when it is correcting an existing row', () => {
    const base = {
      label: 'White',
      forceRest: '20',
      forceStretched: '40',
      restLength: '38',
      stretchedLength: '114',
    };
    const created = toPayload({ ...emptyDraft(), ...base });
    const corrected = toPayload({ ...emptyDraft(), ...base, id: 4 });
    expect(created.ok && 'id' in created.payload).toBe(false);
    expect(corrected.ok && 'id' in corrected.payload ? corrected.payload.id : null).toBe(4);
  });

  it('refuses a band with no numbers, field by field, and never throws', () => {
    const check = toPayload({ ...emptyDraft(), label: 'White' });
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.errors.label).toBeUndefined();
    expect(check.errors.forceRest).toBe(copy.equipmentNumberRequired);
    expect(check.errors.forceStretched).toBe(copy.equipmentNumberRequired);
    expect(check.errors.restLength).toBe(copy.equipmentNumberRequired);
    expect(check.errors.stretchedLength).toBe(copy.equipmentNumberRequired);
  });

  it('refuses a zero or an unreadable number as a measurement', () => {
    const check = toPayload({
      ...emptyDraft(),
      label: 'White',
      forceRest: '0',
      forceStretched: 'abc',
      restLength: '38',
      stretchedLength: '114',
    });
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.errors.forceRest).toBe(copy.equipmentNumberRequired);
    expect(check.errors.forceStretched).toBe(copy.equipmentNumberRequired);
  });

  it('refuses a stretched force below the rest force', () => {
    const check = toPayload({
      ...emptyDraft(),
      label: 'White',
      forceRest: '40',
      forceStretched: '20',
      restLength: '38',
      stretchedLength: '114',
    });
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.errors.forceStretched).toBe(copy.equipmentForceOrder);
  });

  it('refuses a stretched length that does not exceed the rest length', () => {
    const check = toPayload({
      ...emptyDraft(),
      label: 'White',
      forceRest: '20',
      forceStretched: '40',
      restLength: '38',
      stretchedLength: '38',
    });
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.errors.stretchedLength).toBe(copy.equipmentLengthOrder);
  });

  it('requires a label, on every kind', () => {
    const check = toPayload({ ...emptyDraft(), kind: 'platform', label: '  ' });
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.errors.label).toBe(copy.equipmentLabelRequired);
  });

  it('carries no force spec on a kind that is not a band', () => {
    const check = toPayload({ ...emptyDraft(), kind: 'platform', label: 'Plate' });
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.payload.bandSpec).toBeNull();
  });

  it('offers the five kinds the schema stores', () => {
    expect([...EQUIPMENT_KINDS]).toEqual([
      'band',
      'free_weight',
      'platform',
      'machine',
      'bodyweight',
    ]);
  });
});
