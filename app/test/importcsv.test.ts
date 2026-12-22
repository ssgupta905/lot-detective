import { analyzeAll } from '../src/core/analyze';
import { sampleImportCsv, SAMPLE_ROW_COUNT, SAMPLE_SUSPECT_LOT } from '../src/core/demo/sampleImport';
import {
  buildImportPlan,
  IMPORT_HEADER,
  MAX_IMPORT_ROWS,
  materialKind,
  parseDelimited,
  parseImport,
  parseLotCell,
  splitProcedure,
} from '../src/core/importcsv';

const ASOF = '2026-12-22';
const header = `${IMPORT_HEADER}\n`;

describe('parseDelimited', () => {
  it('reads plain rows', () => {
    expect(parseDelimited('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps commas inside quotes', () => {
    expect(parseDelimited('a,b\n"one, two",3')).toEqual([
      ['a', 'b'],
      ['one, two', '3'],
    ]);
  });

  it('reads a doubled quote as one quote', () => {
    expect(parseDelimited('a\n"he said ""no"""')).toEqual([['a'], ['he said "no"']]);
  });

  it('reads a newline inside quotes', () => {
    expect(parseDelimited('a,b\n"one\ntwo",3')).toEqual([
      ['a', 'b'],
      ['one\ntwo', '3'],
    ]);
  });

  it('survives CRLF, a byte-order mark and blank lines', () => {
    expect(parseDelimited('﻿a,b\r\n1,2\r\n\r\n3,4\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('accepts tabs when a spreadsheet column range is pasted', () => {
    expect(parseDelimited('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});

describe('parseLotCell', () => {
  it('reads material=lot pairs separated by semicolons', () => {
    expect(parseLotCell('HbA1c reagent=A1-5521; HbA1c control level 2=HC-310').lots).toEqual([
      { material: 'HbA1c reagent', lotNo: 'A1-5521' },
      { material: 'HbA1c control level 2', lotNo: 'HC-310' },
    ]);
  });

  it('accepts a colon as well', () => {
    expect(parseLotCell('TSH reagent: TS-882').lots).toEqual([
      { material: 'TSH reagent', lotNo: 'TS-882' },
    ]);
  });

  it('reports a pair with no lot number rather than guessing', () => {
    const read = parseLotCell('HbA1c reagent');
    expect(read.lots).toEqual([]);
    expect(read.bad).toEqual(['HbA1c reagent']);
  });
});

describe('parseImport', () => {
  const good = `${header}2026-12-01,HbA1c,Failed,HPLC analyzer 3,HbA1c column maintenance v4,HbA1c reagent=A1-5521,`;

  it('reads a good row', () => {
    const read = parseImport(good, ASOF);
    expect(read.problems).toEqual([]);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]).toMatchObject({
      rowNo: 2,
      date: '2026-12-01',
      assay: 'HbA1c',
      outcome: 'FAILED',
      analyzer: 'HPLC analyzer 3',
    });
  });

  it('takes the columns in any order and names the ones it ignores', () => {
    const read = parseImport(
      'outcome,lots,test,date,sample id\nPassed,HbA1c reagent=A1-5604,HbA1c,2026-12-01,12345',
      ASOF,
    );
    expect(read.problems).toEqual([]);
    expect(read.rows[0]?.outcome).toBe('WORKED');
    expect(read.ignoredColumns).toEqual(['sample id']);
  });

  it('reads outcome words in any case', () => {
    for (const [word, outcome] of [
      ['passed', 'WORKED'],
      ['FAILED', 'FAILED'],
      ['Warning', 'PARTIAL'],
      ['invalid', 'INCONCLUSIVE'],
    ] as const) {
      const read = parseImport(`${header}2026-12-01,HbA1c,${word},,,HbA1c reagent=A1-5521,`, ASOF);
      expect(read.problems).toEqual([]);
      expect(read.rows[0]?.outcome).toBe(outcome);
    }
  });

  it('names the row and the fix for an outcome it does not know', () => {
    const read = parseImport(`${header}2026-12-01,HbA1c,ok,,,HbA1c reagent=A1-5521,`, ASOF);
    expect(read.rows).toEqual([]);
    expect(read.problems).toEqual([
      { rowNo: 2, message: 'Outcome “ok” isn’t one of Passed, Failed, Warning, Invalid.' },
    ]);
  });

  it('refuses a date that is not a date, and one that never happened', () => {
    expect(parseImport(`${header}01/12/2026,HbA1c,Passed,,,HbA1c reagent=A1-5521,`, ASOF).problems[0]?.message).toContain(
      'isn’t a date',
    );
    expect(parseImport(`${header}2026-02-30,HbA1c,Passed,,,HbA1c reagent=A1-5521,`, ASOF).problems[0]?.message).toContain(
      'isn’t a date',
    );
  });

  it('refuses a QC run dated in the future', () => {
    const read = parseImport(`${header}2027-01-05,HbA1c,Passed,,,HbA1c reagent=A1-5521,`, ASOF);
    expect(read.problems[0]?.message).toContain('is in the future');
  });

  it('asks for a test name and for at least one material', () => {
    expect(parseImport(`${header}2026-12-01,,Passed,,,HbA1c reagent=A1-5521,`, ASOF).problems[0]?.message).toContain(
      'no test',
    );
    expect(parseImport(`${header}2026-12-01,HbA1c,Passed,,,,`, ASOF).problems[0]?.message).toContain(
      'no materials',
    );
  });

  it('says which column the header is missing', () => {
    const read = parseImport('date,test,outcome\n2026-12-01,HbA1c,Passed', ASOF);
    expect(read.rows).toEqual([]);
    expect(read.problems[0]?.message).toContain('“lots”');
    expect(read.problems[0]?.message).toContain(IMPORT_HEADER);
  });

  it('keeps the good rows when one row is bad', () => {
    const read = parseImport(
      `${header}2026-12-01,HbA1c,Passed,,,HbA1c reagent=A1-5521,\n2026-12-02,HbA1c,ok,,,HbA1c reagent=A1-5521,\n2026-12-03,HbA1c,Failed,,,HbA1c reagent=A1-5521,`,
      ASOF,
    );
    expect(read.rows.map((row) => row.rowNo)).toEqual([2, 4]);
    expect(read.problems.map((problem) => problem.rowNo)).toEqual([3]);
  });

  it('stops at the cap and says so', () => {
    const line = '2026-12-01,HbA1c,Passed,,,HbA1c reagent=A1-5521,';
    const read = parseImport(header + Array(MAX_IMPORT_ROWS + 5).fill(line).join('\n'), ASOF);
    expect(read.rows).toHaveLength(MAX_IMPORT_ROWS);
    expect(read.problems[0]?.message).toContain(`first ${MAX_IMPORT_ROWS}`);
  });

  it('has something to say about an empty paste', () => {
    expect(parseImport('   ', ASOF).problems[0]?.message).toContain('nothing to read');
  });
});

describe('buildImportPlan', () => {
  it('reads a material kind off its name', () => {
    expect(materialKind('HbA1c reagent')).toBe('REAGENT');
    expect(materialKind('HbA1c control level 2')).toBe('CONTROL');
    expect(materialKind('Multi-analyte calibrator')).toBe('CALIBRATOR');
    expect(materialKind('Wash buffer')).toBe('OTHER');
  });

  it('splits a procedure version off its name', () => {
    expect(splitProcedure('HbA1c column maintenance v4')).toEqual({
      name: 'HbA1c column maintenance',
      version: '4',
    });
    expect(splitProcedure('Daily startup')).toEqual({ name: 'Daily startup', version: '1' });
  });

  it('introduces each material, lot, analyzer and procedure exactly once', () => {
    const read = parseImport(
      `${header}2026-12-01,HbA1c,Passed,HPLC analyzer 3,HbA1c column maintenance v4,HbA1c reagent=A1-5521; HbA1c control level 2=HC-310,\n2026-12-02,HbA1c,Failed,HPLC analyzer 3,HbA1c column maintenance v4,HbA1c reagent=A1-5521; HbA1c control level 2=HC-310,`,
      ASOF,
    );
    const plan = buildImportPlan(read.rows);
    expect(plan.catalog.reagents).toHaveLength(2);
    expect(plan.catalog.lots).toHaveLength(2);
    expect(plan.catalog.instruments).toHaveLength(1);
    expect(plan.catalog.protocols).toHaveLength(1);
    expect(plan.runs).toHaveLength(2);
    expect(plan.runs[0]?.lotIds).toHaveLength(2);
  });

  it('leaves the analyzer and the procedure off a row that has none', () => {
    const plan = buildImportPlan(
      parseImport(`${header}2026-12-01,HbA1c,Passed,,,HbA1c reagent=A1-5521,`, ASOF).rows,
    );
    expect(plan.runs[0]?.instrumentId).toBeUndefined();
    expect(plan.runs[0]?.protocolId).toBeUndefined();
    expect(plan.catalog.instruments).toEqual([]);
  });
});

describe('the built-in sample', () => {
  const read = parseImport(sampleImportCsv(ASOF), ASOF);

  it('is clean', () => {
    expect(read.problems).toEqual([]);
    expect(read.rows).toHaveLength(SAMPLE_ROW_COUNT);
    expect(SAMPLE_ROW_COUNT).toBe(40);
  });

  it('is not the demo lab', () => {
    const tests = new Set(read.rows.map((row) => row.assay));
    expect([...tests].sort()).toEqual(['HbA1c', 'TSH']);
    const lots = new Set(read.rows.flatMap((row) => row.lots.map((lot) => lot.lotNo)));
    expect(lots.has('24-117')).toBe(false);
    expect(lots.has('CR-88')).toBe(false);
  });

  it('hides one bad lot that the engine finds on its own', () => {
    const plan = buildImportPlan(read.rows);
    const runs = plan.runs.map((run, index) => ({ ...run, key: `IMP-${index + 1}` }));
    const analyses = analyzeAll(runs, { asOf: ASOF });
    const hba1c = analyses.find((analysis) => analysis.assay === 'HbA1c');
    expect(hba1c).toBeDefined();
    const suspects = (hba1c?.factors ?? []).filter((factor) => factor.state === 'SUSPECT');
    expect(suspects).toHaveLength(1);
    const found = plan.catalog.lots.find((lot) => lot.id === suspects[0]?.factor.id);
    expect(found?.lotNo).toBe(SAMPLE_SUSPECT_LOT);
    expect(suspects[0]?.runsWith).toBe(10);
    expect(suspects[0]?.failsWith).toBe(8);
  });

  it('finds nothing in the test where there is nothing to find', () => {
    const plan = buildImportPlan(read.rows);
    const runs = plan.runs.map((run, index) => ({ ...run, key: `IMP-${index + 1}` }));
    const tsh = analyzeAll(runs, { asOf: ASOF }).find((analysis) => analysis.assay === 'TSH');
    expect((tsh?.factors ?? []).filter((factor) => factor.state !== 'CLEAR')).toEqual([]);
  });
});
