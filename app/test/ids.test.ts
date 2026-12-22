import { makeId, shortHash, slug, uniqueId } from '../src/core/ids';

describe('slug', () => {
  it('lower-cases and collapses anything that is not alphanumeric', () => {
    expect(slug('hs-Troponin I reagent')).toBe('hs-troponin-i-reagent');
    expect(slug('  Chemistry analyzer A  ')).toBe('chemistry-analyzer-a');
    expect(slug('---')).toBe('');
  });
});

describe('shortHash', () => {
  it('is deterministic and separates different inputs', () => {
    expect(shortHash('troponin')).toBe(shortHash('troponin'));
    expect(shortHash('troponin')).not.toBe(shortHash('creatinine'));
  });
});

describe('makeId', () => {
  it('is readable and stable', () => {
    expect(makeId('lot', 'hs-Troponin I reagent', '24-117')).toBe(
      'lot-hs-troponin-i-reagent-24-117',
    );
    expect(makeId('mat', 'Creatinine reagent')).toBe('mat-creatinine-reagent');
  });

  it('fits the VARCHAR(64) key columns and still separates long names', () => {
    const base = 'Cardiac marker control, multi-level, extended stability formulation';
    const a = makeId('lot', `${base} alpha`, '24-117');
    const b = makeId('lot', `${base} beta`, '24-117');
    expect(a.length).toBeLessThanOrEqual(64);
    expect(b.length).toBeLessThanOrEqual(64);
    expect(a).not.toBe(b);
  });

  it('still returns something usable when the name has no letters', () => {
    expect(makeId('mat', '???').startsWith('mat-')).toBe(true);
  });
});

describe('uniqueId', () => {
  it('returns the candidate when it is free', () => {
    expect(uniqueId('mat-troponin', new Set())).toBe('mat-troponin');
  });

  it('appends a counter when the name is already taken', () => {
    const taken = new Set(['mat-troponin']);
    expect(uniqueId('mat-troponin', taken)).toBe('mat-troponin-2');
    expect(uniqueId('mat-troponin', new Set([...taken, 'mat-troponin-2']))).toBe(
      'mat-troponin-3',
    );
  });

  it('never exceeds the column width', () => {
    const long = 'lot-' + 'x'.repeat(60);
    expect(uniqueId(long, new Set([long])).length).toBeLessThanOrEqual(64);
  });
});
