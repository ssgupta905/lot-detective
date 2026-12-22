import { analyzeAll } from '../src/core/analyze';
import { TROPONIN, buildDemoLab, simulateRuns } from '../src/core/demo/demoLab';
import { affectedRuns, methodsParagraph, supplierReportFacts } from '../src/core/facts';
import { warningsForRun } from '../src/core/warnings';

const AS_OF = '2026-12-10';
const lab = buildDemoLab(AS_OF);

describe('facts for drafting', () => {
  it('lists every run that used a lot, oldest first', () => {
    const affected = affectedRuns('24-117', lab.runs);
    expect(affected).toHaveLength(12); // 11 counted + 1 inconclusive
    expect(affected.map((r) => r.date)).toEqual([...affected.map((r) => r.date)].sort());
  });

  it('builds supplier report facts without simulated runs', () => {
    const runs = [...lab.runs, ...simulateRuns(lab)];
    const facts = supplierReportFacts('24-117', lab.catalog, runs, {
      comparisonLotId: '24-089',
      control: { suspectOutcome: 'FAILED', comparisonOutcome: 'WORKED', comparisonLotNo: '24-089' },
    });
    expect(facts).toMatchObject({
      reagent: 'hs-Troponin I reagent',
      vendor: 'Northbeam Diagnostics',
      catalogNo: 'NB-4410',
      lotNo: '24-117',
      failed: 9,
      worked: 2,
      comparison: { lotNo: '24-089', failed: 3, worked: 22 },
    });
    expect(facts?.runs.every((r) => !r.simulated)).toBe(true);
    expect(supplierReportFacts('nope', lab.catalog, runs)).toBeNull();
  });

  it('writes an exact methods sentence', () => {
    const keys = lab.runs.filter((r) => r.assay === TROPONIN && r.lotIds.includes('24-089')).slice(0, 2).map((r) => r.key);
    expect(methodsParagraph(keys, lab.runs, lab.catalog)).toBe(
      'hs-Troponin I (2 QC runs) used hs-Troponin I reagent (Northbeam Diagnostics, NB-4410, lot 24-089); Cardiac marker control (Quillstone Controls, QR-220, lot QC-71); Substrate solution (Lumenfold, LF-90, lots SUB-5, SUB-6); hs-Troponin I calibrator (Northbeam Diagnostics, NB-4411, lot CAL-12), on Immunoassay analyzer 1, following procedure Troponin QC v4.',
    );
  });
});

describe('warningsForRun', () => {
  it('flags a suspect instrument as well as the lots', () => {
    const analyses = analyzeAll(lab.runs, { asOf: AS_OF });
    const w = warningsForRun({ assay: 'Creatinine', lotIds: ['CR-90', 'C1-31'], instrumentId: 'chem-b', protocolId: 'creat-v1' }, lab.catalog, analyses, AS_OF);
    expect(w).toEqual([
      { factor: { type: 'instrument', id: 'chem-b' }, level: 'warning', code: 'SUSPECT', message: 'Chemistry analyzer B is a suspect in recent failed Creatinine QC runs (7 of 11 failed).' },
    ]);
    const coag = warningsForRun({ assay: 'PT/INR', lotIds: ['K-288'], protocolId: 'coag-v2' }, lab.catalog, analyses, AS_OF);
    expect(coag.map((x) => x.code)).toEqual(['EXPIRED', 'WATCH']);
  });
});
