import { benjaminiHochberg, describeFailures, fisherGreater, percent, plainOdds } from '../src/core/stats';

// Reference values from scipy.stats.fisher_exact(table, alternative='greater')
describe('fisherGreater', () => {
  it.each([
    ['tea tasting', [3, 1, 1, 3], 0.24285714285714283],
    ['demo lot 24-117', [9, 2, 3, 22], 0.00010372079010435351],
    ['demo lot MM-88', [6, 4, 2, 16], 0.011046924090402348],
    ['demo Cycler B', [7, 4, 1, 16], 0.0018580453363062058],
    ['no failures with the factor', [0, 5, 5, 0], 1],
    ['perfect separation', [5, 0, 0, 5], 0.003968253968253969],
    ['small sample', [2, 1, 3, 20], 0.08461538461538462],
    ['empty comparison group', [3, 0, 0, 0], 1],
  ])('%s', (_name, [a, b, c, d], expected) => {
    expect(fisherGreater(a as number, b as number, c as number, d as number)).toBeCloseTo(expected as number, 12);
  });

  it('rejects counts that are not non-negative integers', () => {
    expect(() => fisherGreater(-1, 2, 3, 4)).toThrow();
    expect(() => fisherGreater(1.5, 2, 3, 4)).toThrow();
  });

  it('returns 1 when everything failed or everything worked', () => {
    expect(fisherGreater(4, 0, 6, 0)).toBe(1);
    expect(fisherGreater(0, 4, 0, 6)).toBe(1);
  });
});

describe('benjaminiHochberg', () => {
  it('matches the reference adjustment and keeps input order', () => {
    const q = benjaminiHochberg([0.01, 0.04, 0.03, 0.005, 0.5]);
    [0.025, 0.05, 0.05, 0.025, 0.5].forEach((v, i) => expect(q[i]).toBeCloseTo(v, 12));
  });

  it('handles an empty family and caps at 1', () => {
    expect(benjaminiHochberg([])).toEqual([]);
    expect(benjaminiHochberg([0.9, 0.95])).toEqual([0.95, 0.95]);
  });
});

describe('plain language', () => {
  it.each([
    [0.00005, 'less than 1 in 10,000'],
    [0.0006223, 'about 1 in 1,600'],
    [0.0333, 'about 1 in 30'],
    [0.15, 'about 1 in 7'],
    [0.25, 'could easily be chance'],
    [Number.NaN, 'could easily be chance'],
  ])('plainOdds(%p)', (p, words) => expect(plainOdds(p)).toBe(words));

  it('describes failures and rates', () => {
    expect(describeFailures(9, 11)).toBe('9 of 11 QC runs failed');
    expect(describeFailures(1, 1)).toBe('1 of 1 QC run failed');
    expect(describeFailures(2, 4, 1)).toBe('2 of 4 QC runs failed (1 with a warning)');
    expect(percent(0.818)).toBe('82%');
    expect(percent(Number.NaN)).toBe('n/a');
  });
});
