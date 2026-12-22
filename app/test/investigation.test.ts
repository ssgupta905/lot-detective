import {
  INVESTIGATION_TASKS,
  crossoverComment,
  investigationDescription,
  investigationSummary,
} from '../src/core/investigation';
import type { InvestigationInput } from '../src/core/investigation';

const browseUrl = (key: string) => `/browse/${key}`;

const input: InvestigationInput = {
  lotNo: '24-117',
  material: 'hs-Troponin I reagent',
  assay: 'hs-Troponin I',
  evidence: [
    '9 of 11 QC runs failed with lot 24-117 (82%), against 12% in the 25 other QC runs.',
    'Odds of a gap this big by chance, allowing for the 6 things checked: about 1 in 1,600.',
  ],
  failsWith: 9,
  runsWith: 11,
  cannotSeparate: [],
  crossover:
    'Run the same control material side by side on the same analyzer on the same day: once with lot 24-117, once with lot 24-089.',
  runs: [
    { key: 'LAB-821', date: '2026-11-14', analyzer: 'Immunoassay analyzer 1', outcome: 'FAILED' },
    { key: 'LAB-826', date: '2026-11-19', analyzer: 'Immunoassay analyzer 1', outcome: 'WORKED' },
    { key: 'LAB-830', date: '2026-11-21', analyzer: null, outcome: 'INCONCLUSIVE' },
  ],
};

/** Every string anywhere in the document, so assertions can read it as a person would. */
const allText = (node: unknown): string => {
  if (node === null || typeof node !== 'object') return '';
  const record = node as Record<string, unknown>;
  const own = typeof record.text === 'string' ? record.text : '';
  const children = Array.isArray(record.content)
    ? record.content.map(allText).join(' ')
    : '';
  return `${own} ${children}`.trim();
};

describe('investigationSummary', () => {
  it('says the lot, the material and the count', () => {
    expect(investigationSummary(input)).toBe(
      'Investigate lot 24-117 (hs-Troponin I reagent): 9 of 11 QC runs failed',
    );
  });
});

describe('investigationDescription', () => {
  const doc = investigationDescription(input, browseUrl);
  const prose = allText(doc);

  it('is a valid ADF document', () => {
    expect(doc.type).toBe('doc');
    expect(doc.version).toBe(1);
    expect(Array.isArray(doc.content)).toBe(true);
  });

  it('quotes the card\'s evidence word for word', () => {
    for (const line of input.evidence) expect(prose).toContain(line);
  });

  it('lists every QC run, with a link and the outcome a person sees', () => {
    for (const run of input.runs) expect(prose).toContain(run.key);
    expect(prose).toContain('Failed');
    expect(prose).toContain('Passed');
    expect(prose).toContain('Invalid');
    expect(JSON.stringify(doc)).toContain('/browse/LAB-821');
  });

  it('writes dates the way a person does', () => {
    expect(prose).toContain('14 Nov 2026');
    expect(prose).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('copes with a run that has no analyzer', () => {
    expect(prose).toContain('—');
  });

  it('carries the checklist', () => {
    for (const task of INVESTIGATION_TASKS) expect(prose).toContain(task);
  });

  it('carries the crossover design and its other names', () => {
    expect(prose).toContain(input.crossover as string);
    expect(prose).toContain('parallel testing or a lot-to-lot comparison');
  });

  it('ends with the disclaimer', () => {
    expect(prose).toContain('is not a medical device');
  });

  it('says what cannot be ruled out, when something cannot', () => {
    const confounded = investigationDescription(
      {
        ...input,
        cannotSeparate: [
          {
            name: 'Chemistry analyzer B',
            line: 'was used in 9 of these 10 QC runs.',
          },
        ],
      },
      browseUrl,
    );
    const text = allText(confounded);
    expect(text).toContain('What can’t be ruled out yet');
    expect(text).toContain('Chemistry analyzer B');
    expect(text).toContain('A split check can.');
  });

  it('leaves that section out when there is nothing to say', () => {
    expect(prose).not.toContain('What can’t be ruled out yet');
  });

  it('names no person, and mentions patients only to say it holds no patient data', () => {
    const withoutDisclaimer = prose.toLowerCase().split('it holds no patient data')[0] ?? '';
    expect(withoutDisclaimer).not.toMatch(/patient|operator|technologist|assignee/);
  });

  it('never calls a lot safe or tells anyone what to report', () => {
    expect(prose.toLowerCase()).not.toMatch(/is safe|release the result|report the result/);
  });
});

describe('crossoverComment', () => {
  it('states the verdict, the lot and the date in words', () => {
    expect(
      crossoverComment({
        lotNo: '24-117',
        verdictLabel: 'Confirmed bad',
        sentence: 'it failed side by side with lot 24-089, which passed',
        decidedOn: '2026-12-22',
      }),
    ).toBe(
      'Crossover check recorded in Lot Detective on 22 Dec 2026. Lot 24-117: Confirmed bad. It failed side by side with lot 24-089, which passed.',
    );
  });
});
