import { supplierComplaintDraft, traceabilityDraft } from '../src/core/drafts';
import { methodsParagraph, supplierReportFacts } from '../src/core/facts';
import { TROPONIN, buildDemoLab } from '../src/core/demo/demoLab';

const AS_OF = '2026-12-21';
const lab = buildDemoLab(AS_OF);

const facts = supplierReportFacts('24-117', lab.catalog, lab.runs, {
  comparisonLotId: '24-089',
  control: {
    suspectOutcome: 'FAILED',
    comparisonOutcome: 'WORKED',
    comparisonLotNo: '24-089',
  },
})!;

describe('supplierComplaintDraft', () => {
  const draft = supplierComplaintDraft(facts);

  it('names the material, lot and manufacturer', () => {
    expect(draft).toContain('hs-Troponin I reagent (reagent)');
    expect(draft).toContain('Lot number: 24-117');
    expect(draft).toContain('Northbeam Diagnostics');
  });

  it('gives the counts and the comparison lot', () => {
    expect(draft).toContain('9 failed');
    expect(draft).toContain('lot 24-089 of the same material failed 3 of 25');
  });

  it('reports the crossover check in plain words', () => {
    expect(draft).toContain('Lot 24-117: failed');
    expect(draft).toContain('Lot 24-089: passed');
  });

  it('lists the QC runs behind the claim, with their work item keys', () => {
    for (const run of facts.runs) expect(draft).toContain(run.key);
  });

  it('says the dates the lot was in use, the way a person writes them', () => {
    expect(draft).toMatch(/In use: \d{1,2} \w{3} \d{4} to \d{1,2} \w{3} \d{4}/);
    expect(draft).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('asks, and never demands or diagnoses', () => {
    expect(draft).toContain('investigate this lot');
    expect(draft).not.toMatch(/safe|unsafe|recall|defective|negligen/i);
  });

  it('never mentions a person or a patient', () => {
    expect(draft).not.toMatch(/operator|technologist|patient|specimen/i);
  });

  it('names the analyzer and the control material a manufacturer will ask about', () => {
    expect(draft).toContain('The analyzer was Immunoassay analyzer 1.');
    expect(draft).toContain('Cardiac marker control lot QC-71');
  });

  it('says how many runs were invalid and not counted', () => {
    expect(draft).toMatch(/1 further run was invalid and is not counted above\./);
  });

  it('is a draft, not something the app sent', () => {
    expect(draft).toContain('Please reply to the sender.');
  });
});

describe('traceabilityDraft', () => {
  it('wraps the methods paragraph with its work items', () => {
    const keys = lab.runs
      .filter((run) => run.assay === TROPONIN)
      .slice(0, 2)
      .map((run) => run.key);
    const draft = traceabilityDraft({
      paragraph: methodsParagraph(keys, lab.runs, lab.catalog),
      runKeys: keys,
      asOf: AS_OF,
    });
    expect(draft).toContain('hs-Troponin I');
    expect(draft).toContain('Immunoassay analyzer 1');
    expect(draft).toContain(keys.join(', '));
  });

  it('says so plainly when there is nothing to describe', () => {
    expect(
      traceabilityDraft({ paragraph: '', runKeys: ['LAB-999'], asOf: AS_OF }),
    ).toBe('No QC runs were found for those work items.');
  });
});
