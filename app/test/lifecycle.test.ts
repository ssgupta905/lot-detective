import { applyControl, applySplitControl, deriveLotStatus } from '../src/core/lifecycle';
import type { LotStatus, Run } from '../src/core/types';
import { run, runs } from './helpers';

describe('deriveLotStatus', () => {
  it.each(['QUARANTINED', 'CONFIRMED_BAD', 'RETIRED'] as LotStatus[])('never overrides %s', (status) => {
    const d = deriveLotStatus({ status }, 'CLEAR', runs(12, ['A'], 'WORKED'));
    expect(d).toMatchObject({ status, changed: false });
  });

  it('follows the analysis', () => {
    expect(deriveLotStatus({ status: 'IN_USE' }, 'SUSPECT', [])).toMatchObject({ status: 'SUSPECT', changed: true });
    expect(deriveLotStatus({ status: 'IN_USE' }, 'WATCH', [])).toMatchObject({ status: 'WATCH', changed: true });
    expect(deriveLotStatus({ status: 'WATCH' }, 'CLEAR', [])).toMatchObject({ status: 'IN_USE', changed: true });
    expect(deriveLotStatus({ status: 'IN_USE' }, undefined, [])).toMatchObject({ status: 'IN_USE', changed: false });
  });

  it('clears a flagged lot after 10 runs in a row that worked', () => {
    const history: Run[] = [...runs(5, ['A'], 'FAILED', 60), ...runs(10, ['A'], 'WORKED', 40)];
    expect(deriveLotStatus({ status: 'SUSPECT' }, 'SUSPECT', history)).toMatchObject({ status: 'CLEARED', changed: true });
  });

  it('does not clear after 9 successes, or when a partial run breaks the streak', () => {
    const nine = [...runs(5, ['A'], 'FAILED', 60), ...runs(9, ['A'], 'WORKED', 40)];
    expect(deriveLotStatus({ status: 'SUSPECT' }, 'SUSPECT', nine).status).toBe('SUSPECT');
    const partial = [...runs(9, ['A'], 'WORKED', 40), run(['A'], 'PARTIAL', 30)];
    expect(deriveLotStatus({ status: 'WATCH' }, 'WATCH', partial).status).toBe('WATCH');
    const inconclusiveIgnored = [...runs(10, ['A'], 'WORKED', 40), run(['A'], 'INCONCLUSIVE', 5)];
    expect(deriveLotStatus({ status: 'WATCH' }, 'WATCH', inconclusiveIgnored).status).toBe('CLEARED');
  });

  it('keeps a cleared lot cleared until it fails again and the analysis agrees', () => {
    const cleared = { status: 'CLEARED' as LotStatus, statusSince: '2026-11-01' };
    const before = runs(4, ['A'], 'FAILED', 60);
    expect(deriveLotStatus(cleared, 'SUSPECT', before).status).toBe('CLEARED');
    const after = [...before, run(['A'], 'FAILED', 5)];
    expect(deriveLotStatus(cleared, 'WATCH', after).status).toBe('CLEARED');
    expect(deriveLotStatus(cleared, 'SUSPECT', after)).toMatchObject({ status: 'SUSPECT', changed: true });
  });
});

describe('applyControl', () => {
  it.each([
    ['FAILED', 'WORKED', 'CONFIRMED_BAD', 'CONFIRMED_BAD'],
    ['WORKED', 'WORKED', 'CLEARED', 'CLEARED'],
    ['FAILED', 'FAILED', 'INCONCLUSIVE', 'SUSPECT'],
    ['WORKED', 'FAILED', 'INCONCLUSIVE', 'SUSPECT'],
    ['PARTIAL', 'WORKED', 'INCONCLUSIVE', 'SUSPECT'],
  ] as const)('suspect %s, comparison %s → %s', (suspectOutcome, comparisonOutcome, verdict, status) => {
    expect(applyControl('SUSPECT', { suspectOutcome, comparisonOutcome })).toMatchObject({ verdict, status });
  });

  it('leaves a retired lot retired', () => {
    expect(applyControl('RETIRED', { suspectOutcome: 'FAILED', comparisonOutcome: 'WORKED' })).toMatchObject({
      verdict: 'CONFIRMED_BAD',
      status: 'RETIRED',
      changed: false,
    });
  });
});

describe('applySplitControl', () => {
  const labels = { first: 'lot MM-88', second: 'Cycler B' };
  it.each([
    ['FAILED', 'WORKED', 'FIRST', "It's lot MM-88."],
    ['WORKED', 'FAILED', 'SECOND', "It's Cycler B."],
    ['FAILED', 'FAILED', 'BOTH', 'Both failed'],
    ['WORKED', 'WORKED', 'NEITHER', 'Both worked'],
    ['INCONCLUSIVE', 'WORKED', 'INCONCLUSIVE', 'Repeat'],
  ] as const)('%s / %s → %s', (firstWithoutSecond, secondWithoutFirst, verdict, phrase) => {
    const r = applySplitControl(labels, { firstWithoutSecond, secondWithoutFirst });
    expect(r.verdict).toBe(verdict);
    expect(r.reason).toContain(phrase);
  });
});
