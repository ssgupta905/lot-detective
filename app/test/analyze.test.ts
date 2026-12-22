import { analyzeAll, analyzeAssay, factorKey, factorsOf, resolveOptions, suspectBoard } from '../src/core/analyze';
import type { FactorStats, Run } from '../src/core/types';
import { AS_OF, run, runs } from './helpers';

const opts = { asOf: AS_OF };
const find = (fs: FactorStats[], key: string) => {
  const f = fs.find((x) => factorKey(x.factor) === key);
  if (!f) throw new Error(`missing ${key}`);
  return f;
};

describe('analyzeAssay', () => {
  it('names a clearly bad lot a suspect and lists the runs behind the numbers', () => {
    const data = [...runs(8, ['A'], 'FAILED', 40), ...runs(2, ['A'], 'WORKED', 30), ...runs(4, ['N'], 'FAILED', 80), ...runs(16, ['N'], 'WORKED', 70)];
    const a = analyzeAssay(data, 'X', opts);
    const lotA = find(a.factors, 'lot:A');
    expect(lotA.state).toBe('SUSPECT');
    expect([lotA.failsWith, lotA.runsWith, lotA.failsWithout, lotA.runsWithout]).toEqual([8, 10, 4, 20]);
    expect(lotA.pValue).toBeCloseTo(0.002654716597745083, 12);
    expect(lotA.runKeys).toHaveLength(10);
    const dates = lotA.runKeys.map((k) => data.find((r) => r.key === k)?.date ?? '');
    expect([...dates].sort()).toEqual(dates);
    expect(find(a.factors, 'lot:N').state).toBe('CLEAR');
    expect(a.factors[0]?.factor.id).toBe('A');
  });

  it('sets aside a first suspect so a second one is not masked', () => {
    const data = [
      ...runs(8, ['A'], 'FAILED', 50), ...runs(2, ['A'], 'WORKED', 40),
      ...runs(3, ['B'], 'FAILED', 35), ...runs(1, ['B'], 'WORKED', 31),
      ...runs(1, ['N'], 'FAILED', 89), ...runs(15, ['N'], 'WORKED', 88),
    ];
    const a = analyzeAssay(data, 'X', opts);
    const b = find(a.factors, 'lot:B');
    // Against all other runs B looks like chance (p = 0.163); with A's runs set aside it doesn't.
    expect(b.state).toBe('SUSPECT');
    expect(b.pValue).toBeCloseTo(0.013415892672858618, 12);
    expect(b.adjustedFor).toEqual([{ type: 'lot', id: 'A' }]);
    expect(b.runsWithout).toBe(16);
    expect(b.setAsideRunKeys).toEqual([]);
    expect(find(a.factors, 'lot:A').state).toBe('SUSPECT');
  });

  it('needs 3 runs to watch and 4 to suspect', () => {
    const base = runs(19, ['N'], 'WORKED', 80);
    const three = analyzeAssay([...base, ...runs(3, ['S'], 'FAILED', 20)], 'X', opts);
    expect(find(three.factors, 'lot:S').state).toBe('WATCH');
    const four = analyzeAssay([...base, ...runs(4, ['S'], 'FAILED', 20)], 'X', opts);
    expect(find(four.factors, 'lot:S').state).toBe('SUSPECT');
    const two = analyzeAssay([...base, ...runs(2, ['S'], 'FAILED', 20)], 'X', opts);
    expect(find(two.factors, 'lot:S').state).toBe('CLEAR');
  });

  it('never flags a small gap, however many runs', () => {
    const data = [...runs(12, ['E'], 'FAILED', 80), ...runs(48, ['E'], 'WORKED', 70), ...runs(4, ['N'], 'WORKED', 10)];
    const e = find(analyzeAssay(data, 'X', { ...opts, windowDays: 120 }).factors, 'lot:E');
    expect(e.rateWith - e.rateWithout).toBeLessThan(0.25);
    expect(e.state).toBe('CLEAR');
  });

  it('counts a partial run as half in rates and leaves it out of the test', () => {
    const data = [
      run(['P'], 'FAILED', 5), run(['P'], 'FAILED', 6), run(['P'], 'PARTIAL', 7), run(['P'], 'WORKED', 8),
      ...runs(10, ['N'], 'WORKED', 40),
    ];
    const p = find(analyzeAssay(data, 'X', opts).factors, 'lot:P');
    expect(p.rateWith).toBeCloseTo(0.625, 12);
    expect(p.partialsWith).toBe(1);
    expect(p.pValue).toBeCloseTo(0.038461538461538464, 12);
  });

  it('ignores inconclusive runs and runs outside the window', () => {
    const inWindow = runs(5, ['N'], 'WORKED', 30);
    const data = [...inWindow, run(['N'], 'INCONCLUSIVE', 3), run(['N'], 'FAILED', 91), run(['N'], 'FAILED', -1)];
    const a = analyzeAssay(data, 'X', opts);
    expect(a.totalRuns).toBe(5);
    expect(a.windowStart).toBe('2026-09-11');
    expect(find(a.factors, 'lot:N').runKeys).toEqual(inWindow.map((r) => r.key));
  });

  it("can't test a factor that was in every run", () => {
    const data = [...runs(5, ['A'], 'FAILED', 20, { instrumentId: 'i1' }), ...runs(10, ['N'], 'WORKED', 50, { instrumentId: 'i1' })];
    const i1 = find(analyzeAssay(data, 'X', opts).factors, 'instrument:i1');
    expect(i1.testable).toBe(false);
    expect(i1.state).toBe('CLEAR');
    expect(i1.qValue).toBe(1);
  });

  it('reports confounded factors together, with the counts split both ways', () => {
    const data: Run[] = [
      ...runs(6, ['M'], 'FAILED', 30, { instrumentId: 'B' }), ...runs(3, ['M'], 'WORKED', 20, { instrumentId: 'B' }),
      run(['M'], 'WORKED', 15, { instrumentId: 'A' }),
      run(['N'], 'FAILED', 70, { instrumentId: 'B' }), run(['N'], 'WORKED', 69, { instrumentId: 'B' }),
      run(['N'], 'FAILED', 68, { instrumentId: 'A' }), ...runs(15, ['N'], 'WORKED', 67, { instrumentId: 'A' }),
    ];
    const a = analyzeAssay(data, 'X', opts);
    const m = find(a.factors, 'lot:M');
    const b = find(a.factors, 'instrument:B');
    expect([m.state, b.state]).toEqual(['SUSPECT', 'SUSPECT']);
    expect(m.confoundedWith).toEqual([{ type: 'instrument', id: 'B' }]);
    expect(b.confoundedWith).toEqual([{ type: 'lot', id: 'M' }]);
    expect(m.strata).toEqual([
      { by: { type: 'instrument', id: 'B' }, withBoth: { runs: 9, fails: 6 }, withoutOther: { runs: 1, fails: 0 }, otherWithout: { runs: 2, fails: 1 } },
    ]);
    expect(m.adjustedFor).toEqual([]);
  });

  it('never treats people as factors', () => {
    const r = { ...run(['A'], 'FAILED'), instrumentId: 'i1', protocolId: 'p1', operator: 'someone' } as Run;
    expect(factorsOf(r).map(factorKey)).toEqual(['lot:A', 'instrument:i1', 'protocol:p1']);
  });

  it('gives the same answer whatever order the runs arrive in', () => {
    const data = [...runs(8, ['A'], 'FAILED', 40), ...runs(2, ['A'], 'WORKED', 30), ...runs(3, ['B'], 'FAILED', 35), ...runs(16, ['N'], 'WORKED', 80)];
    const shuffled = [...data].reverse().sort((x, y) => (x.key.length % 2) - (y.key.length % 2));
    expect(analyzeAssay(shuffled, 'X', opts)).toEqual(analyzeAssay(data, 'X', opts));
  });

  it('analyses each assay separately and builds a suspect board', () => {
    const data = [...runs(5, ['A'], 'FAILED', 20), ...runs(10, ['N'], 'WORKED', 50), ...runs(5, ['A'], 'WORKED', 20, { assay: 'Y' }), ...runs(5, ['N'], 'WORKED', 50, { assay: 'Y' })];
    const all = analyzeAll(data, opts);
    expect(all.map((a) => a.assay)).toEqual(['X', 'Y']);
    expect(find(all[1]?.factors ?? [], 'lot:A').state).toBe('CLEAR');
    expect(suspectBoard(all).map((f) => `${f.assay}/${f.factor.id}`)).toEqual(['X/A']);
  });

  it('fills in defaults without letting undefined options erase them', () => {
    expect(resolveOptions({ asOf: AS_OF, windowDays: undefined, alpha: 0.01 })).toEqual({
      asOf: AS_OF, windowDays: 90, minRunsWatch: 3, minRunsSuspect: 4, minEffect: 0.25, alpha: 0.01, confoundShare: 0.8,
    });
  });
});
