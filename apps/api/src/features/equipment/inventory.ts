// The owner's equipment inventory (card t_a90b41c1, D5), seeded by migration
// 0012. Five 38 in bands (Orange through Heavy Green — Black and Blue Kong are
// not the owner's) and the three platforms he owns.
//
// The bands' lengths/widths/thicknesses are the vendor's published dimensions;
// `ratedLbfMin/Max` is the published SINGLED rating, a label value — never a
// force-curve point. The force-spec columns stay NULL on every seeded band:
// band volume remains unavailable until the owner measures/enters a spec.
// The plates publish no dimensions, so none are stored.

import type { EquipmentKind, EquipmentView } from '@healthforge/shared/schemas';

export interface InventoryEquipmentRow {
  label: string;
  kind: EquipmentKind;
  lengthIn: number | null;
  widthIn: number | null;
  thicknessIn: number | null;
  ratedLbfMin: number | null;
  ratedLbfMax: number | null;
  workingLoadLbf: number | null;
  routing: string | null;
  handling: string | null;
  notes: string | null;
}

function band(
  label: string,
  widthIn: number,
  thicknessIn: number,
  layers: number,
  ratedLbfMin: number,
  ratedLbfMax: number,
): InventoryEquipmentRow {
  return {
    label,
    kind: 'band',
    lengthIn: 38,
    widthIn,
    thicknessIn,
    ratedLbfMin,
    ratedLbfMax,
    workingLoadLbf: null,
    routing: null,
    handling: null,
    notes: `${layers} latex layers; doubled rating ${ratedLbfMin * 2}–${ratedLbfMax * 2} lbf; 3× rest = 114 in stretch ceiling; no measured force curve — band volume stays unavailable until the spec is entered`,
  };
}

export function platform(label: string, routing: string, handling: string): InventoryEquipmentRow {
  return {
    label,
    kind: 'platform',
    lengthIn: null,
    widthIn: null,
    thicknessIn: null,
    ratedLbfMin: null,
    ratedLbfMax: null,
    workingLoadLbf: 1_000,
    routing,
    handling,
    notes: null,
  };
}

export const EQUIPMENT_INVENTORY: readonly InventoryEquipmentRow[] = [
  band('Orange 38 in band', 0.25, 0.125, 12, 5, 10),
  band('Yellow 38 in band', 0.25, 0.25, 25, 10, 20),
  band('White 38 in band', 0.5, 0.25, 25, 20, 40),
  band('Light Green 38 in band', 1, 0.25, 25, 40, 80),
  band('Heavy Green 38 in band', 2, 0.25, 25, 80, 160),
  platform(
    'CyberPlate',
    '12 rollers (4 main, 8 side); the band contacts only spinning rollers',
    'UHMWPE bearing surfaces; 8 screw locations',
  ),
  platform(
    'Plate (original, pre-CyberPlate)',
    'curved notches at both short ends; no rollers',
    'never step off the footplate under tension; inspect before use and stop if you feel flexing; a cork/foam block keeps the bar off the feet',
  ),
  platform(
    'T Plate',
    'single band channel passing underneath the platform, on small feet',
    'always lift with two feet on the platform when the band runs through the main channel; minor deformation over time is expected',
  ),
];

/** The seeded columns a DB row must reproduce, in the view's spelling. */
export function inventoryView(
  row: InventoryEquipmentRow,
): Omit<EquipmentView, 'id' | 'createdAt' | 'updatedAt' | 'bandSpec'> {
  return {
    label: row.label,
    kind: row.kind,
    lengthIn: row.lengthIn,
    widthIn: row.widthIn,
    thicknessIn: row.thicknessIn,
    ratedLbfMin: row.ratedLbfMin,
    ratedLbfMax: row.ratedLbfMax,
    workingLoadLbf: row.workingLoadLbf,
    routing: row.routing,
    handling: row.handling,
    notes: row.notes,
  };
}
