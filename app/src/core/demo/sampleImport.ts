/**
 * The sample a judge can paste without having a laboratory's export to hand.
 *
 * Deliberately not the demo lab: different tests, different manufacturers' materials,
 * different analyzers, and a different bad lot. If the board can name a suspect in
 * this, it is not replaying a scripted demo — it is reading a table it was handed.
 *
 * The story: HbA1c reagent lot A1-5521 went into use about five weeks ago and most of
 * the QC runs on it have failed, while the lot before it was almost clean. The
 * control material, the analyzer and the procedure version are the same across every
 * HbA1c run here, so none of them can be the difference — exactly the shape a
 * laboratory sees after a lot change. TSH runs alongside it with nothing wrong.
 *
 * Pure: no Forge imports.
 */
import { addDays } from '../dates';
import { IMPORT_HEADER } from '../importcsv';

interface SampleRow {
  /** Days before today. */
  ago: number;
  test: string;
  outcome: string;
  analyzer: string;
  procedure: string;
  lots: string;
  note: string;
}

const HBA1C = 'HbA1c';
const TSH = 'TSH';
const HPLC = 'HPLC analyzer 3';
const IMMUNO = 'Immunoassay analyzer 4';
const HB_PROC = 'HbA1c column maintenance v4';
const TSH_PROC = 'TSH calibration v2';
const HB_CONTROL = 'HbA1c control level 2=HC-310';
const TSH_CONTROL = 'TSH control level 1=TC-45';

const PASS_NOTE = '';
const FAIL_NOTE = 'First result. Control repeated and accepted.';

const hba1c = (ago: number, lot: string, outcome: string): SampleRow => ({
  ago,
  test: HBA1C,
  outcome,
  analyzer: HPLC,
  procedure: HB_PROC,
  lots: `HbA1c reagent=${lot}; ${HB_CONTROL}`,
  note: outcome === 'Failed' ? FAIL_NOTE : PASS_NOTE,
});

const tsh = (ago: number, lot: string, outcome: string): SampleRow => ({
  ago,
  test: TSH,
  outcome,
  analyzer: IMMUNO,
  procedure: TSH_PROC,
  lots: `TSH reagent=${lot}; ${TSH_CONTROL}`,
  note: outcome === 'Failed' ? FAIL_NOTE : PASS_NOTE,
});

/** The lot before the suspect one: twelve runs, one failure. */
const PREVIOUS: SampleRow[] = [70, 66, 63, 60, 57, 54, 51, 48, 45, 42, 39, 36].map((ago) =>
  hba1c(ago, 'A1-5604', ago === 54 ? 'Failed' : 'Passed'),
);

/** The suspect: ten runs, eight failures. */
const SUSPECT: SampleRow[] = [33, 30, 27, 24, 21, 18, 15, 12, 8, 4].map((ago) =>
  hba1c(ago, 'A1-5521', ago === 27 || ago === 12 ? 'Passed' : 'Failed'),
);

/** TSH, two lots, nothing to find: the sample has to be able to say "no" as well. */
const TSH_RUNS: SampleRow[] = [
  ...[68, 61, 54, 47, 40, 33, 26, 19, 12].map((ago) =>
    tsh(ago, 'TS-882', ago === 47 ? 'Failed' : 'Passed'),
  ),
  ...[64, 57, 50, 43, 36, 29, 22, 15, 6].map((ago) =>
    tsh(ago, 'TS-901', ago === 29 ? 'Failed' : 'Passed'),
  ),
];

const ROWS: SampleRow[] = [...PREVIOUS, ...SUSPECT, ...TSH_RUNS].sort((a, b) => b.ago - a.ago);

export const SAMPLE_ROW_COUNT = ROWS.length;

/** The lot the sample hides, so a test can assert the board finds it. */
export const SAMPLE_SUSPECT_LOT = 'A1-5521';

const quote = (value: string): string =>
  /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The sample as pasteable CSV, dated relative to today so it is always in the window. */
export const sampleImportCsv = (asOf: string): string => {
  const lines = [IMPORT_HEADER];
  for (const row of ROWS) {
    lines.push(
      [addDays(asOf, -row.ago), row.test, row.outcome, row.analyzer, row.procedure, row.lots, row.note]
        .map(quote)
        .join(','),
    );
  }
  return lines.join('\n');
};
