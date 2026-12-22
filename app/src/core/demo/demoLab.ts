/**
 * Deterministic demo lab for a clinical laboratory. Dates are relative to `asOf`, so the story
 * looks the same on any day. Manufacturers are invented and analyzers are generic. Every run is a
 * QC run on control material: there is no patient data here, or anywhere in the app.
 *
 * Planted stories, with the counts the tests check:
 *
 *  1. hs-Troponin I: reagent lot 24-117 (opened ~40 days ago) failed 9 of 11 QC runs, against
 *     3 of 25 on lot 24-089. Strong SUSPECT.
 *  2. hs-Troponin I: the newly opened control lot QC-77 failed 2 of 3 runs. WATCH; one more
 *     failure makes it a suspect, and `simulateRuns` adds three to show the flip.
 *  3. Creatinine: reagent lot CR-88 was loaded on Chemistry analyzer B for 9 of its 10 runs.
 *     Both are suspects and confounded: the app refuses to pick one and proposes a split check.
 *  4. PT/INR: control reconstitution procedure v2 failed 4 of 8 runs, v3 none of 8. WATCH:
 *     a procedure, not a person.
 *  5. Two Invalid runs (a short sample and a probe error) that are left out of every number.
 *  6. Lot register extras: a fresh unused lot (24-131), a lot expiring in 9 days (SUB-5) and an
 *     expired control still in the register (K-288).
 */
import { addDays } from '../dates';
import { syntheticFailures } from '../whatif';
import type { Catalog, Outcome, Run } from '../types';

export interface DemoRun extends Run {
  title: string;
}

export interface DemoLab {
  asOf: string;
  spaceKey: string;
  catalog: Catalog;
  runs: DemoRun[];
}

export const DEMO_SPACE_KEY = 'LAB';
export const TROPONIN = 'hs-Troponin I';
export const CREATININE = 'Creatinine';
export const PTINR = 'PT/INR';

/** Shift names for run titles. No sample or patient identifiers, by design. */
const SHIFTS = ['morning', 'afternoon', 'evening', 'night'];

const F: Outcome = 'FAILED';
const W: Outcome = 'WORKED';

export function demoCatalog(asOf: string): Catalog {
  const d = (n: number) => addDays(asOf, n);
  return {
    reagents: [
      { id: 'tni-reagent', name: 'hs-Troponin I reagent', kind: 'REAGENT', vendor: 'Northbeam Diagnostics', catalogNo: 'NB-4410' },
      { id: 'cardiac-control', name: 'Cardiac marker control', kind: 'CONTROL', vendor: 'Quillstone Controls', catalogNo: 'QR-220' },
      { id: 'substrate', name: 'Substrate solution', kind: 'OTHER', vendor: 'Lumenfold', catalogNo: 'LF-90' },
      { id: 'creat-reagent', name: 'Creatinine reagent', kind: 'REAGENT', vendor: 'Halvard Diagnostics', catalogNo: 'HV-2X' },
      // Control levels are separate products, so each level is its own material.
      { id: 'chem-control-1', name: 'Chemistry control level 1', kind: 'CONTROL', vendor: 'Castlemere Controls', catalogNo: 'PL-311' },
      { id: 'chem-control-2', name: 'Chemistry control level 2', kind: 'CONTROL', vendor: 'Castlemere Controls', catalogNo: 'PL-312' },
      { id: 'coag-control-1', name: 'Coagulation control level 1', kind: 'CONTROL', vendor: 'Assaywright', catalogNo: 'AW-C1' },
      { id: 'coag-control-2', name: 'Coagulation control level 2', kind: 'CONTROL', vendor: 'Assaywright', catalogNo: 'AW-C2' },
      // One lot each, used in every QC run of their test. A factor present in every
      // run has nothing to compare with, so these cannot move any planted number;
      // they are here because a laboratory reads a register expecting to see the
      // calibrator and the reagent, not only the controls.
      { id: 'tni-calibrator', name: 'hs-Troponin I calibrator', kind: 'CALIBRATOR', vendor: 'Northbeam Diagnostics', catalogNo: 'NB-4411' },
      { id: 'creat-calibrator', name: 'Creatinine calibrator', kind: 'CALIBRATOR', vendor: 'Halvard Diagnostics', catalogNo: 'HV-2C' },
      { id: 'pt-reagent', name: 'PT reagent', kind: 'REAGENT', vendor: 'Assaywright', catalogNo: 'AW-PT' },
    ],
    lots: [
      { id: '24-089', reagentId: 'tni-reagent', lotNo: '24-089', received: d(-130), expiry: d(230), status: 'IN_USE' },
      { id: '24-117', reagentId: 'tni-reagent', lotNo: '24-117', received: d(-40), expiry: d(320), status: 'IN_USE' },
      { id: '24-131', reagentId: 'tni-reagent', lotNo: '24-131', received: d(-3), expiry: d(360), status: 'IN_USE' },
      { id: 'QC-71', reagentId: 'cardiac-control', lotNo: 'QC-71', received: d(-150), expiry: d(150), status: 'IN_USE' },
      { id: 'QC-77', reagentId: 'cardiac-control', lotNo: 'QC-77', received: d(-28), expiry: d(330), status: 'IN_USE' },
      { id: 'SUB-5', reagentId: 'substrate', lotNo: 'SUB-5', received: d(-130), expiry: d(9), status: 'IN_USE' },
      { id: 'SUB-6', reagentId: 'substrate', lotNo: 'SUB-6', received: d(-95), expiry: d(120), status: 'IN_USE' },
      { id: 'CR-88', reagentId: 'creat-reagent', lotNo: 'CR-88', received: d(-32), expiry: d(200), status: 'IN_USE' },
      { id: 'CR-90', reagentId: 'creat-reagent', lotNo: 'CR-90', received: d(-140), expiry: d(60), status: 'IN_USE' },
      { id: 'CR-91', reagentId: 'creat-reagent', lotNo: 'CR-91', received: d(-5), expiry: d(365), status: 'IN_USE' },
      { id: 'C1-31', reagentId: 'chem-control-1', lotNo: 'C1-31', received: d(-160), expiry: d(200), status: 'IN_USE' },
      { id: 'C2-33', reagentId: 'chem-control-2', lotNo: 'C2-33', received: d(-95), expiry: d(270), status: 'IN_USE' },
      { id: 'K-288', reagentId: 'coag-control-1', lotNo: 'K-288', received: d(-300), expiry: d(-20), status: 'IN_USE' },
      { id: 'K-301', reagentId: 'coag-control-1', lotNo: 'K-301', received: d(-120), expiry: d(45), status: 'IN_USE' },
      { id: 'K-302', reagentId: 'coag-control-2', lotNo: 'K-302', received: d(-100), expiry: d(80), status: 'IN_USE' },
      { id: 'CAL-12', reagentId: 'tni-calibrator', lotNo: 'CAL-12', received: d(-120), expiry: d(240), status: 'IN_USE' },
      { id: 'CAL-40', reagentId: 'creat-calibrator', lotNo: 'CAL-40', received: d(-110), expiry: d(250), status: 'IN_USE' },
      { id: 'PT-300', reagentId: 'pt-reagent', lotNo: 'PT-300', received: d(-100), expiry: d(200), status: 'IN_USE' },
    ],
    instruments: [
      { id: 'immuno-1', name: 'Immunoassay analyzer 1' },
      { id: 'chem-a', name: 'Chemistry analyzer A' },
      { id: 'chem-b', name: 'Chemistry analyzer B' },
      { id: 'coag-1', name: 'Coagulation analyzer 1' },
    ],
    protocols: [
      { id: 'tni-v4', name: 'Troponin QC', version: 'v4', assay: TROPONIN },
      { id: 'creat-v1', name: 'Creatinine QC', version: 'v1', assay: CREATININE },
      { id: 'coag-v2', name: 'Control reconstitution', version: 'v2', assay: PTINR },
      { id: 'coag-v3', name: 'Control reconstitution', version: 'v3', assay: PTINR },
    ],
  };
}

type Spec = Omit<DemoRun, 'key' | 'date'> & { offset: number };

const spread = (i: number, n: number, from: number, to: number) => from + Math.round((i * (to - from)) / (n - 1));
const cycle = <T>(items: readonly T[], i: number) => items[i % items.length] as T;

function troponinSpecs(): Spec[] {
  const substrate = ['SUB-5', 'SUB-6'];
  const base = (i: number, reagent: string, control: string, outcome: Outcome, offset: number): Spec => ({
    assay: TROPONIN,
    title: `QC run: hs-Troponin I, ${cycle(SHIFTS, i)}`,
    lotIds: [reagent, control, cycle(substrate, i), 'CAL-12'],
    instrumentId: 'immuno-1',
    protocolId: 'tni-v4',
    outcome,
    offset,
  });
  const out: Spec[] = [];
  // 20 older runs on the established lots: one ordinary out-of-control event
  for (let i = 0; i < 20; i++) out.push(base(i, '24-089', 'QC-71', i === 7 ? F : W, spread(i, 20, -86, -40)));
  // 16 recent runs once reagent lot 24-117 is opened (and control lot QC-77 arrives)
  const recent: Array<[string, string, Outcome]> = [
    ['24-117', 'QC-71', F], ['24-089', 'QC-71', W], ['24-117', 'QC-71', F], ['24-117', 'QC-71', W],
    ['24-089', 'QC-77', F], ['24-117', 'QC-71', F], ['24-117', 'QC-71', F], ['24-089', 'QC-77', W],
    ['24-117', 'QC-71', F], ['24-117', 'QC-71', F], ['24-089', 'QC-71', W], ['24-117', 'QC-71', W],
    ['24-117', 'QC-71', F], ['24-089', 'QC-77', F], ['24-117', 'QC-71', F], ['24-117', 'QC-71', F],
  ];
  recent.forEach(([p, s, o], j) => out.push(base(20 + j, p, s, o, spread(j, 16, -38, -2))));
  out.push({
    ...base(37, '24-117', 'QC-71', 'INCONCLUSIVE', -15),
    title: 'QC run: hs-Troponin I, night (short sample)',
  });
  return out;
}

function creatinineSpecs(): Spec[] {
  // The two control levels alternate, as a chemistry bench runs them.
  const levels = ['C1-31', 'C2-33'];
  const base = (i: number, reagent: string, analyzer: string, outcome: Outcome, offset: number): Spec => ({
    assay: CREATININE,
    title: `QC run: Creatinine, ${cycle(SHIFTS, i)}`,
    lotIds: [reagent, cycle(levels, i), 'CAL-40'],
    instrumentId: analyzer,
    protocolId: 'creat-v1',
    outcome,
    offset,
  });
  const out: Spec[] = [];
  // 18 older runs on reagent lot CR-90: mostly Chemistry analyzer A
  for (let i = 0; i < 18; i++) {
    const analyzer = i === 8 || i === 14 ? 'chem-b' : 'chem-a';
    const outcome = i === 5 || i === 14 ? F : W;
    out.push(base(i, 'CR-90', analyzer, outcome, spread(i, 18, -84, -34)));
  }
  // 10 recent runs on CR-88: all but one on Chemistry analyzer B, which is what makes
  // the lot and the analyzer impossible to tell apart from the numbers alone.
  const recent: Array<[string, Outcome]> = [
    ['chem-b', F], ['chem-b', F], ['chem-b', W], ['chem-b', F], ['chem-a', W],
    ['chem-b', F], ['chem-b', W], ['chem-b', F], ['chem-b', W], ['chem-b', F],
  ];
  recent.forEach(([c, o], j) => out.push(base(18 + j, 'CR-88', c, o, spread(j, 10, -30, -2))));
  out.push({
    ...base(29, 'CR-88', 'chem-b', 'INCONCLUSIVE', -12),
    title: 'QC run: Creatinine, afternoon (probe error)',
  });
  return out;
}

function ptinrSpecs(): Spec[] {
  const levels = ['K-301', 'K-302'];
  const base = (i: number, protocolId: string, outcome: Outcome, offset: number): Spec => ({
    assay: PTINR,
    title: `QC run: PT/INR, ${cycle(SHIFTS, i)}`,
    lotIds: [cycle(levels, i), 'PT-300'],
    instrumentId: 'coag-1',
    protocolId,
    outcome,
    offset,
  });
  const out: Spec[] = [];
  // Reconstitution procedure v2 failed half its runs; v3 none. A procedure, not a person.
  const v2: Outcome[] = [F, F, W, W, F, F, W, W];
  v2.forEach((o, i) => out.push(base(i, 'coag-v2', o, spread(i, 8, -86, -46))));
  for (let j = 0; j < 8; j++) out.push(base(8 + j, 'coag-v3', W, spread(j, 8, -42, -4)));
  return out;
}

const ASSAY_ORDER: Record<string, number> = { [TROPONIN]: 0, [CREATININE]: 1, [PTINR]: 2 };

/**
 * Builds the demo lab. Runs are keyed in date order through `keyFor`; pass the keys of the work
 * items the seeder created (index 0 is the oldest run). Defaults to LAB-1, LAB-2, ...
 */
export function buildDemoLab(asOf: string, keyFor: (index: number) => string = (i) => `LAB-${i + 1}`): DemoLab {
  const specs = [...troponinSpecs(), ...creatinineSpecs(), ...ptinrSpecs()]
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.offset - b.s.offset || (ASSAY_ORDER[a.s.assay] ?? 9) - (ASSAY_ORDER[b.s.assay] ?? 9) || a.i - b.i)
    .map(({ s }) => s);
  const runs: DemoRun[] = specs.map(({ offset, ...rest }, index) => ({
    ...rest,
    key: keyFor(index),
    date: addDays(asOf, offset),
    // Created by Load demo lab: counted in every number and every draft, and removed
    // by Reset. Distinct from `simulated`, which Simulate runs sets (see simulateRuns).
    demo: true,
  }));
  return { asOf, spaceKey: DEMO_SPACE_KEY, catalog: demoCatalog(asOf), runs };
}

/**
 * The demo's Simulate runs button: `count` new failed hs-Troponin I QC runs with control lot
 * QC-77, dated today. With the default of 3, QC-77 moves from Watch to Suspect.
 *
 * These carry both flags. `demo` so Reset removes them; `simulated` so they are counted in the
 * statistics but kept out of the supplier complaint and the traceability record, because no such
 * QC run was actually performed.
 */
export function simulateRuns(lab: DemoLab, count = 3, keyFor?: (index: number) => string): DemoRun[] {
  const extra = syntheticFailures(lab.runs, { type: 'lot', id: 'QC-77' }, TROPONIN, count, { asOf: lab.asOf }, 'SIM');
  const substrate = ['SUB-5', 'SUB-6'];
  return extra.map((r, i) => ({
    ...r,
    // Rotate the substrate lot so repeated clicks only add evidence against QC-77
    lotIds: r.lotIds.map((id) => (id.startsWith('SUB-') ? cycle(substrate, i) : id)),
    key: keyFor ? keyFor(i) : r.key,
    title: 'Simulated QC run: hs-Troponin I with control lot QC-77',
    demo: true,
  }));
}
