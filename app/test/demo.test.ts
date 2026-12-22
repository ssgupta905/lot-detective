import { analyzeAll, factorKey, lotUsage, suspectBoard } from '../src/core/analyze';
import { addDays } from '../src/core/dates';
import { CREATININE, PTINR, TROPONIN, buildDemoLab, simulateRuns } from '../src/core/demo/demoLab';
import { explainFactor, factorTitle, suggestControl } from '../src/core/explain';
import { applySplitControl, deriveAllLotStatuses } from '../src/core/lifecycle';
import { suggestAlternatives, warningsForLots } from '../src/core/warnings';
import { failuresToSuspect } from '../src/core/whatif';
import type { AssayAnalysis, FactorStats } from '../src/core/types';

const AS_OF = '2026-12-10';
const lab = buildDemoLab(AS_OF);
const analyses = analyzeAll(lab.runs, { asOf: AS_OF });
const assay = (name: string) => analyses.find((a) => a.assay === name) as AssayAnalysis;
const factor = (name: string, key: string) => assay(name).factors.find((f) => factorKey(f.factor) === key) as FactorStats;

describe('demo lab data', () => {
  it('has 82 runs (2 inconclusive) inside the 90-day window, keyed oldest first', () => {
    expect(lab.runs).toHaveLength(82);
    expect(lab.runs.filter((r) => r.outcome === 'INCONCLUSIVE')).toHaveLength(2);
    expect(lab.runs.map((r) => r.key)).toEqual(lab.runs.map((_, i) => `LAB-${i + 1}`));
    const dates = lab.runs.map((r) => r.date);
    expect([...dates].sort()).toEqual(dates);
    expect(dates.every((d) => d >= addDays(AS_OF, -90) && d < AS_OF)).toBe(true);
    // Load demo lab marks runs `demo`, never `simulated`: they count everywhere.
    expect(lab.runs.every((r) => r.title.length > 0 && r.demo === true && !r.simulated)).toBe(true);
  });

  it('is deterministic and takes the seeded work item keys', () => {
    expect(buildDemoLab(AS_OF)).toEqual(lab);
    const keyed = buildDemoLab(AS_OF, (i) => `LAB-${100 + i}`);
    expect(keyed.runs[0]?.key).toBe('LAB-100');
  });

  it('only references lots, instruments and protocols in its catalog', () => {
    const ids = new Set(lab.catalog.lots.map((l) => l.id));
    expect(lab.runs.every((r) => r.lotIds.every((id) => ids.has(id)))).toBe(true);
    expect(lab.runs.every((r) => lab.catalog.instruments.some((i) => i.id === r.instrumentId))).toBe(true);
    expect(lab.runs.every((r) => lab.catalog.protocols.some((p) => p.id === r.protocolId && p.assay === r.assay))).toBe(true);
  });
});

describe('demo lab stories', () => {
  it('1. hs-Troponin I: reagent lot 24-117 is a strong suspect', () => {
    const f = factor(TROPONIN, 'lot:24-117');
    expect(f.state).toBe('SUSPECT');
    expect([f.failsWith, f.runsWith, f.failsWithout, f.runsWithout]).toEqual([9, 11, 3, 25]);
    expect(f.pValue).toBeCloseTo(0.00010372079010435351, 15);
    expect(assay(TROPONIN).testedFactors).toBe(6);
  });

  it('2. hs-Troponin I: control lot QC-77 is on watch, one failure away from suspect', () => {
    const f = factor(TROPONIN, 'lot:QC-77');
    expect(f.state).toBe('WATCH');
    expect([f.failsWith, f.runsWith, f.failsWithout, f.runsWithout]).toEqual([2, 3, 1, 22]);
    expect(f.adjustedFor).toEqual([{ type: 'lot', id: '24-117' }]);
    expect(failuresToSuspect(lab.runs, f.factor, TROPONIN, { asOf: AS_OF })).toBe(1);
  });

  it('3. Creatinine: lot CR-88 and Chemistry analyzer B are confounded suspects', () => {
    const mix = factor(CREATININE, 'lot:CR-88');
    const cycler = factor(CREATININE, 'instrument:chem-b');
    expect([mix.state, cycler.state]).toEqual(['SUSPECT', 'SUSPECT']);
    expect(mix.pValue).toBeCloseTo(0.011046924090402348, 14);
    expect(cycler.pValue).toBeCloseTo(0.0018580453363062058, 14);
    expect(mix.confoundedWith).toEqual([cycler.factor]);
    expect(cycler.confoundedWith).toEqual([mix.factor]);
  });

  it('4. PT/INR: reconstitution procedure v2 is on watch', () => {
    const f = factor(PTINR, 'protocol:coag-v2');
    expect(f.state).toBe('WATCH');
    expect(f.pValue).toBeCloseTo(0.038461538461538464, 14);
  });

  it('5. the calibrators and the PT reagent are in the register but cannot move a number', () => {
    // One lot each, in every QC run of their test. A factor present in every run has
    // no comparison group, so it is untestable by construction. If a later change
    // makes one of them testable, every planted number is at risk and this fails.
    for (const [lotId, assayName] of [
      ['CAL-12', TROPONIN],
      ['CAL-40', CREATININE],
      ['PT-300', PTINR],
    ] as const) {
      const lot = lab.catalog.lots.find((l) => l.id === lotId);
      expect(lot).toBeDefined();
      const runs = lab.runs.filter((r) => r.assay === assayName);
      expect(runs.every((r) => r.lotIds.includes(lotId))).toBe(true);
      const f = factor(assayName, `lot:${lotId}`);
      expect(f.testable).toBe(false);
      expect(f.state).toBe('CLEAR');
    }
    // And the register now shows all three kinds the pitch promises.
    const kinds = new Set(lab.catalog.reagents.map((m) => m.kind));
    expect(kinds).toContain('REAGENT');
    expect(kinds).toContain('CALIBRATOR');
    expect(kinds).toContain('CONTROL');
  });

  it('flags nothing else', () => {
    expect(suspectBoard(analyses).map((f) => `${f.assay}/${factorKey(f.factor)}`)).toEqual([
      'hs-Troponin I/lot:24-117',
      'Creatinine/instrument:chem-b',
      'Creatinine/lot:CR-88',
      'hs-Troponin I/lot:QC-77',
      'PT/INR/protocol:coag-v2',
    ]);
  });

  it('tells the same story on any day', () => {
    const later = buildDemoLab('2027-01-20');
    const board = suspectBoard(analyzeAll(later.runs, { asOf: '2027-01-20' }));
    expect(board.map((f) => f.state)).toEqual(['SUSPECT', 'SUSPECT', 'SUSPECT', 'WATCH', 'WATCH']);
  });

  it('simulated failures flip QC-77 to suspect and are marked simulated, not just demo', () => {
    const sim = simulateRuns(lab);
    expect(sim).toHaveLength(3);
    expect(sim.every((r) => r.simulated && r.demo && r.date === AS_OF && r.outcome === 'FAILED' && r.lotIds.includes('QC-77'))).toBe(true);
    expect(sim.some((r) => r.lotIds.includes('24-117'))).toBe(false);
    expect(new Set(sim.map((r) => r.lotIds.find((id) => id.startsWith('SUB-')))).size).toBe(2);
    const after = analyzeAll([...lab.runs, ...sim], { asOf: AS_OF });
    const states = Object.fromEntries(suspectBoard(after).map((f) => [factorKey(f.factor), f.state]));
    expect(states['lot:QC-77']).toBe('SUSPECT');
    expect(states['lot:24-117']).toBe('SUSPECT');
    expect(Object.keys(states)).not.toContain('lot:SUB-5');
    expect(Object.keys(states)).not.toContain('lot:SUB-6');
  });
});

describe('demo lab around the analysis', () => {
  const statuses = Object.fromEntries(deriveAllLotStatuses(lab.catalog.lots, analyses, lab.runs).map((d) => [d.lotId, d.status]));

  it('derives lot statuses', () => {
    expect(statuses).toMatchObject({ '24-117': 'SUSPECT', 'QC-77': 'WATCH', 'CR-88': 'SUSPECT', '24-089': 'IN_USE', '24-131': 'IN_USE' });
  });

  it('warns before a run with risky lots', () => {
    const lots = lab.catalog.lots.map((l) => ({ ...l, status: statuses[l.id] ?? l.status }));
    const codes = warningsForLots(['24-117', 'QC-71', 'SUB-5', 'K-288'], lots, AS_OF).map((w) => `${w.lotId}:${w.code}`);
    expect(codes).toEqual(['24-117:SUSPECT', 'K-288:EXPIRED', 'SUB-5:EXPIRES_SOON']);
  });

  it('suggests proven lots first, then fresh ones', () => {
    const usage = lotUsage(analyses);
    expect(suggestAlternatives('24-117', lab.catalog, usage, AS_OF)).toEqual([
      { lotId: '24-089', lotNo: '24-089', reason: 'Used in 25 recent QC runs without standing out.' },
      { lotId: '24-131', lotNo: '24-131', reason: 'New lot, received 3 days ago, no QC runs yet.' },
    ]);
    expect(suggestAlternatives('CR-88', lab.catalog, usage, AS_OF).map((a) => a.lotId)).toEqual(['CR-90', 'CR-91']);
    expect(suggestAlternatives('SUB-6', lab.catalog, usage, AS_OF)).toEqual([]);
  });

  it('explains each finding in plain words', () => {
    const tni = explainFactor(factor(TROPONIN, 'lot:24-117'), assay(TROPONIN), lab.catalog);
    expect(tni.title).toBe('Lot 24-117 · hs-Troponin I reagent');
    expect(tni.lines).toEqual([
      '9 of 11 QC runs failed with lot 24-117 (82%), against 12% in the 25 other QC runs.',
      'Odds of a gap this big by chance, allowing for the 6 things checked: about 1 in 1,600.',
    ]);
    const qc77 = explainFactor(factor(TROPONIN, 'lot:QC-77'), assay(TROPONIN), lab.catalog, { failuresToSuspect: 1 });
    expect(qc77.lines).toContain('Compared after setting aside runs with lot 24-117, already a suspect.');
    expect(qc77.lines).toContain('One more failed QC run with lot QC-77 would make it a suspect.');
    const mix = explainFactor(factor(CREATININE, 'lot:CR-88'), assay(CREATININE), lab.catalog);
    expect(mix.lines).toContain("Chemistry analyzer B was used in 9 of these 10 QC runs, so the numbers can\u2019t tell them apart yet. A split check can.");
    const analyzer = explainFactor(factor(TROPONIN, 'instrument:immuno-1'), assay(TROPONIN), lab.catalog);
    expect(analyzer.lines).toEqual(['Used in every QC run of this test in the window, so there is nothing to compare it with.']);
    expect(factorTitle({ type: 'protocol', id: 'coag-v2' }, lab.catalog)).toBe('Procedure: Control reconstitution v2');
  });

  it('proposes the control experiment that would settle each suspect', () => {
    expect(suggestControl(factor(TROPONIN, 'lot:24-117'), assay(TROPONIN), lab.catalog)).toBe(
      'Run the same control material side by side on the same analyzer on the same day: once with lot 24-117, once with lot 24-089. Add patient samples if your procedure calls for them.',
    );
    expect(suggestControl(factor(CREATININE, 'lot:CR-88'), assay(CREATININE), lab.catalog)).toBe(
      'Split them: run lot CR-88 on Chemistry analyzer A, and lot CR-90 on Chemistry analyzer B, on the same day with the same control material.',
    );
    const split = applySplitControl({ first: 'lot CR-88', second: 'Chemistry analyzer B' }, { firstWithoutSecond: 'FAILED', secondWithoutFirst: 'WORKED' });
    expect(split.verdict).toBe('FIRST');
  });
});
