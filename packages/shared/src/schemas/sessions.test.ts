// The session tree's input contract, without a database (tasks 2.1).
//
// These are the rules a caller can violate before any row is touched: a set is one
// kind of load, a logged set carries reps, `pending`/`skipped` carry no actuals, a
// band appears once per stack, `other` needs its label. The service re-checks them
// (MCP and the phone call it directly), so this file pins the schema — the wording
// the surfaces show — and `sessions.test.ts` pins the same refusals at the service.
//
// The attachment vocabulary is a SUBSET of `BandAttachmentSchema` (§13's closed list
// has no `unknown`/`not_applicable`: a stack with no attachment sends none), and
// that subset relation is asserted rather than assumed.

import { describe, expect, it } from 'vitest';

import {
  BandAttachmentSchema,
  SET_ATTACHMENT_VOCABULARY,
  SessionCloseInputSchema,
  SessionOpenInputSchema,
  SetAttachmentInputSchema,
  SetUpsertInputSchema,
} from './index';

const SLOT = { position: 0, name: 'Band pushdown' };
const REF = '0f9b2b7e-6a3d-4a1f-9d1c-2b7f5c8e4a10';
const base = { ref: REF, exercise: SLOT, position: 0 };

function issuePaths(input: unknown): string[] {
  const parsed = SetUpsertInputSchema.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
}

describe('SetUpsertInputSchema', () => {
  it('accepts a band set without a mass, and defaults the state to logged', () => {
    const parsed = SetUpsertInputSchema.parse({
      ...base,
      reps: 5,
      bands: [{ equipmentId: 1 }],
      setup: { doubled: true, orientation: 'longways' },
      attachments: [{ attachment: 'bar' }, { attachment: 'door_anchor' }],
      romMm: 609.6,
    });
    expect(parsed.state).toBe('logged');
    expect(parsed.bands).toHaveLength(1);
    // one setup object for the whole stack, attachments as an ordered list
    expect(parsed.setup?.doubled).toBe(true);
    expect(parsed.attachments?.map((attachment) => attachment.attachment)).toEqual([
      'bar',
      'door_anchor',
    ]);
  });

  it('refuses a positive mass and a band stack together (§8.3.1)', () => {
    const paths = issuePaths({ ...base, reps: 5, kg: 70, bands: [{ equipmentId: 1 }] });
    expect(paths).toContain('kg');
    expect(
      SetUpsertInputSchema.safeParse({
        ...base,
        reps: 5,
        kg: 70,
        bands: [{ equipmentId: 1 }],
      }),
    ).toMatchObject({
      success: false,
      error: { issues: [{ message: expect.stringContaining('one kind of load') }] },
    });
  });

  it('refuses a logged set with no reps, but accepts reps: 0', () => {
    expect(issuePaths({ ...base, kg: 70 })).toContain('reps');
    const zero = SetUpsertInputSchema.safeParse({ ...base, reps: 0, kg: 0 });
    expect(zero.success).toBe(true);
  });

  it('refuses a logged set with neither a mass nor a stack', () => {
    expect(issuePaths({ ...base, reps: 8 })).toContain('kg');
  });

  it('refuses actuals on pending and skipped writes (§8.3.2)', () => {
    expect(issuePaths({ ...base, state: 'pending', reps: 8, kg: 70 })).toContain('state');
    expect(issuePaths({ ...base, state: 'skipped', bands: [{ equipmentId: 1 }] })).toContain(
      'state',
    );
    // an honest skip carries nothing at all
    expect(SetUpsertInputSchema.safeParse({ ...base, state: 'skipped' }).success).toBe(true);
    expect(SetUpsertInputSchema.safeParse({ ...base, state: 'pending' }).success).toBe(true);
  });

  it('refuses the same band twice — doubling is a flag (§8.3.4)', () => {
    const parsed = SetUpsertInputSchema.safeParse({
      ...base,
      reps: 5,
      bands: [{ equipmentId: 1 }, { equipmentId: 1 }],
      romMm: 609.6,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toContain('setup.doubled');
    }
  });

  it('accepts the same implement twice as two attachment rows, in order', () => {
    // two rows are two *attachments*; the band stack's doubling rule does not apply
    const parsed = SetUpsertInputSchema.safeParse({
      ...base,
      reps: 5,
      bands: [{ equipmentId: 1 }],
      attachments: [{ attachment: 'handle' }, { attachment: 'handle' }],
      romMm: 609.6,
    });
    expect(parsed.success).toBe(true);
  });

  it('refuses an "other" attachment without its label', () => {
    const parsed = SetAttachmentInputSchema.safeParse({ attachment: 'other' });
    expect(parsed.success).toBe(false);
    expect(
      SetAttachmentInputSchema.safeParse({ attachment: 'other', label: 'chair leg' }).success,
    ).toBe(true);
  });
});

describe('the attachment vocabulary is a subset of the library enum', () => {
  it('every live value is a BandAttachment, and the two recorded-only values are not offered', () => {
    for (const attachment of SET_ATTACHMENT_VOCABULARY) {
      expect(BandAttachmentSchema.safeParse(attachment).success).toBe(true);
    }
    for (const recordedOnly of ['unknown', 'not_applicable'] as const) {
      expect(SET_ATTACHMENT_VOCABULARY).not.toContain(recordedOnly);
    }
  });
});

describe('SessionOpenInputSchema', () => {
  it('takes a ref, a local date and a title, with the slot optional', () => {
    const parsed = SessionOpenInputSchema.parse({ ref: REF, date: '2026-12-14', title: 'One set' });
    expect(parsed.title).toBe('One set');
    expect(parsed.plan).toBeUndefined();
  });

  it('refuses two exercise slots at the same position', () => {
    const parsed = SessionOpenInputSchema.safeParse({
      ref: REF,
      date: '2026-12-14',
      title: 'Upper A',
      exercises: [
        { position: 0, name: 'Bench' },
        { position: 0, name: 'Row' },
      ],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.path.join('.')).toBe('exercises.1.position');
    }
  });

  it('refuses a ref that could not be an opaque resume key', () => {
    expect(
      SessionOpenInputSchema.safeParse({ ref: 'has spaces', date: '2026-12-14', title: 'x' })
        .success,
    ).toBe(false);
  });
});

describe('SessionCloseInputSchema', () => {
  it('carries the CAS token, and the felt half of the calibration is bounded 0–10', () => {
    expect(SessionCloseInputSchema.safeParse({ ref: REF, version: 2, feltRpe: 8 }).success).toBe(
      true,
    );
    expect(SessionCloseInputSchema.safeParse({ ref: REF, version: 2, feltRpe: 11 }).success).toBe(
      false,
    );
    expect(SessionCloseInputSchema.safeParse({ ref: REF }).success).toBe(false);
  });
});
