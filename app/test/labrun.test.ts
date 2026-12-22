import {
  buildLabRunProperty,
  emptyRun,
  lotSearchField,
  lotSearchTokens,
  normaliseLotNo,
  parseLabRunProperty,
  validateRun,
} from '../src/core/labrun';
import { TROPONIN, demoCatalog } from '../src/core/demo/demoLab';
import type { Catalog, Run } from '../src/core/types';

const AS_OF = '2026-12-21';
const catalog: Catalog = demoCatalog(AS_OF);

const lotIdFor = (lotNo: string): string => {
  const lot = catalog.lots.find((candidate) => candidate.lotNo === lotNo);
  if (lot === undefined) throw new Error(`The demo lot register has no lot ${lotNo}`);
  return lot.id;
};

const troponinRun = (overrides: Partial<Run> = {}): Run => ({
  key: 'LAB-14',
  assay: TROPONIN,
  date: '2026-12-09',
  lotIds: [lotIdFor('24-117')],
  instrumentId: 'immuno-1',
  protocolId: 'tni-v4',
  outcome: 'FAILED',
  ...overrides,
});

describe('normaliseLotNo', () => {
  it('trims and upper-cases so the same lot matches itself', () => {
    expect(normaliseLotNo('  24-117 ')).toBe('24-117');
    expect(normaliseLotNo('cr-88')).toBe('CR-88');
  });
});

describe('lotSearchTokens', () => {
  it('indexes the lot number as written and as a tokeniser-proof alias', () => {
    expect(lotSearchTokens('24-117')).toEqual(['24-117', 'LOT24117']);
  });

  it('ignores a blank lot number', () => {
    expect(lotSearchTokens('   ')).toEqual([]);
  });

  it('falls back to the lot number when it has no alphanumerics', () => {
    expect(lotSearchTokens('--')).toEqual(['--']);
  });
});

describe('lotSearchField', () => {
  it('lists every token once', () => {
    expect(lotSearchField(['24-117', 'CR-88', '24-117'])).toBe(
      '24-117 LOT24117 CR-88 LOTCR88',
    );
  });

  it('is empty for no lots', () => {
    expect(lotSearchField([])).toBe('');
  });
});

describe('validateRun', () => {
  it('accepts a complete QC run', () => {
    expect(validateRun(troponinRun())).toEqual([]);
  });

  it('asks for the test in plain words', () => {
    expect(validateRun(troponinRun({ assay: ' ' }))).toContain(
      'Choose which test this QC run was for.',
    );
  });

  it('rejects a date that is not YYYY-MM-DD', () => {
    expect(validateRun(troponinRun({ date: '09/12/2026' }))).toContain(
      'Give the run date as YYYY-MM-DD.',
    );
  });

  it('asks for at least one lot', () => {
    expect(validateRun(troponinRun({ lotIds: [] }))).toContain(
      'Add at least one lot that this QC run used.',
    );
  });

  it('catches the same lot listed twice', () => {
    const id = lotIdFor('24-117');
    expect(validateRun(troponinRun({ lotIds: [id, id] }))).toContain(
      'The same lot is listed twice. Remove the duplicate.',
    );
  });

  it('never mentions a person, because people are not suspects', () => {
    const problems = validateRun(troponinRun({ assay: '', lotIds: [] }));
    expect(problems.join(' ')).not.toMatch(
      /operator|technologist|scientist|who |technique/i,
    );
  });

  it('never asks for anything patient-related', () => {
    const problems = validateRun(troponinRun({ assay: '', lotIds: [] })).join(' ');
    expect(problems).not.toMatch(/patient|specimen|accession|MRN/i);
  });
});

describe('buildLabRunProperty', () => {
  it('fills every indexed field from the run and the lot register', () => {
    const property = buildLabRunProperty(troponinRun(), catalog, {
      updatedAt: '2026-12-21T04:00:00.000Z',
    });
    expect(property.assay).toBe('hs-Troponin I');
    expect(property.outcome).toBe('FAILED');
    expect(property.runDate).toBe('2026-12-09');
    expect(property.lots).toBe('24-117 LOT24117');
    expect(property.reagents).toBe('hs-Troponin I reagent');
    expect(property.instrument).toBe('Immunoassay analyzer 1');
    expect(property.protocol).toBe('Troponin QC v4');
    expect(property.flagged).toBe('');
    expect(property.schema).toBe(1);
  });

  it('indexes only the flagged lots the run actually used', () => {
    const property = buildLabRunProperty(troponinRun(), catalog, {
      flaggedLotIds: [lotIdFor('24-117'), lotIdFor('CR-88')],
      updatedAt: '2026-12-21T04:00:00.000Z',
    });
    expect(property.flagged).toBe('24-117 LOT24117');
  });

  it('carries no field that identifies a person', () => {
    const property = buildLabRunProperty(troponinRun(), catalog, {
      updatedAt: '2026-12-21T04:00:00.000Z',
    });
    expect(Object.keys(property).join(' ')).not.toMatch(
      /operator|user|account|assignee|reporter|patient/i,
    );
  });

  it('keeps demo and simulated apart', () => {
    const demo = buildLabRunProperty(troponinRun({ demo: true }), catalog, {
      updatedAt: '2026-12-21T04:00:00.000Z',
    });
    expect(demo.demo).toBe(true);
    expect('simulated' in demo).toBe(false);

    const both = buildLabRunProperty(
      troponinRun({ demo: true, simulated: true }),
      catalog,
      { updatedAt: '2026-12-21T04:00:00.000Z' },
    );
    expect([both.demo, both.simulated]).toEqual([true, true]);
  });

  it('leaves optional fields out rather than writing undefined', () => {
    const property = buildLabRunProperty(
      troponinRun({ instrumentId: undefined, protocolId: undefined }),
      catalog,
      { updatedAt: '2026-12-21T04:00:00.000Z' },
    );
    expect('instrumentId' in property).toBe(false);
    expect('measuredValue' in property).toBe(false);
    expect(property.instrument).toBe('');
  });
});

describe('parseLabRunProperty', () => {
  it('round-trips a QC run through the property and back', () => {
    const run = troponinRun({ measuredValue: 1.25, demo: true });
    const property = buildLabRunProperty(run, catalog, {
      updatedAt: '2026-12-21T04:00:00.000Z',
      notes: 'Repeated once, still out of control.',
    });
    const parsed = parseLabRunProperty('LAB-14', JSON.parse(JSON.stringify(property)));
    expect(parsed?.run).toEqual(run);
    expect(parsed?.notes).toBe('Repeated once, still out of control.');
  });

  it('returns null for anything it does not recognise', () => {
    expect(parseLabRunProperty('LAB-1', null)).toBeNull();
    expect(parseLabRunProperty('LAB-1', '24-117')).toBeNull();
    expect(parseLabRunProperty('LAB-1', {})).toBeNull();
    expect(parseLabRunProperty('LAB-1', { outcome: 'EXPLODED' })).toBeNull();
  });

  it('survives a property written without the optional fields', () => {
    const parsed = parseLabRunProperty('LAB-9', {
      assay: 'Creatinine',
      runDate: '2026-12-01',
      outcome: 'WORKED',
    });
    expect(parsed?.run.assay).toBe('Creatinine');
    expect(parsed?.run.lotIds).toEqual([]);
    expect(parsed?.updatedAt).toBe('');
  });
});

describe('emptyRun', () => {
  it('starts on today with nothing chosen, so it does not validate yet', () => {
    const run = emptyRun('LAB-99', AS_OF);
    expect(run.date).toBe(AS_OF);
    expect(validateRun(run).length).toBeGreaterThan(0);
  });
});
