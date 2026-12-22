import { byDateThenKey } from './dates';
import type { AnalysisState, AssayAnalysis, Lot, LotStatus, Outcome, Run } from './types';

/** Statuses only a person (or a crossover check they record) can set. The analysis never overrides them. */
export const PERSON_STATUSES: ReadonlySet<LotStatus> = new Set<LotStatus>(['QUARANTINED', 'CONFIRMED_BAD', 'RETIRED']);

/** A flagged lot that then passes this many QC runs in a row is cleared. */
export const RECOVERY_RUNS = 10;

export interface StatusDecision {
  status: LotStatus;
  changed: boolean;
  reason: string;
}

/**
 * The status a lot should have now, given the latest analysis of the QC runs that used
 * it. `runsOfLot` can be in any order and may include runs outside the analysis window.
 *
 * Quarantined, Confirmed bad and Retired are set by a person and are never overridden:
 * the statistics make a lot a suspect, but only a person closes the case.
 */
export function deriveLotStatus(
  lot: Pick<Lot, 'status' | 'statusSince'>,
  analysis: AnalysisState | undefined,
  runsOfLot: readonly Run[],
  recoveryRuns = RECOVERY_RUNS,
): StatusDecision {
  const current = lot.status;
  const keep = (reason: string): StatusDecision => ({ status: current, changed: false, reason });
  const move = (status: LotStatus, reason: string): StatusDecision => ({ status, changed: status !== current, reason });

  if (PERSON_STATUSES.has(current)) return keep('Set by a person. The analysis never overrides it.');

  const tested = runsOfLot.filter((r) => r.outcome !== 'INCONCLUSIVE').sort(byDateThenKey);

  if (current === 'CLEARED') {
    const since = lot.statusSince;
    const failedSince = since ? tested.filter((r) => r.outcome === 'FAILED' && r.date > since).length : 0;
    if (analysis === 'SUSPECT' && failedSince > 0) {
      return move('SUSPECT', `Failing again since it was cleared (${failedSince} failed QC run${failedSince === 1 ? '' : 's'}).`);
    }
    return keep('Cleared by a crossover check, or by a long run of passes.');
  }

  const flagged = analysis === 'WATCH' || analysis === 'SUSPECT' || current === 'WATCH' || current === 'SUSPECT';
  const lastN = tested.slice(-recoveryRuns);
  if (flagged && lastN.length === recoveryRuns && lastN.every((r) => r.outcome === 'WORKED')) {
    return move('CLEARED', `Passed the last ${recoveryRuns} QC runs in a row.`);
  }
  if (analysis === 'SUSPECT') return move('SUSPECT', 'Named a suspect by the QC run analysis.');
  if (analysis === 'WATCH') return move('WATCH', 'Failing more often than usual, but there are too few QC runs to be sure.');
  return move('IN_USE', current === 'IN_USE' ? 'No unusual failures.' : 'No longer stands out in the QC run analysis.');
}

/** Status decisions for every lot, using each lot's worst state across assays. */
export function deriveAllLotStatuses(
  lots: readonly Lot[],
  analyses: readonly AssayAnalysis[],
  runs: readonly Run[],
  recoveryRuns = RECOVERY_RUNS,
): Array<{ lotId: string } & StatusDecision> {
  const rank: Record<AnalysisState, number> = { SUSPECT: 0, WATCH: 1, CLEAR: 2 };
  const worst = new Map<string, AnalysisState>();
  for (const f of analyses.flatMap((a) => a.factors)) {
    if (f.factor.type !== 'lot') continue;
    const prev = worst.get(f.factor.id);
    if (!prev || rank[f.state] < rank[prev]) worst.set(f.factor.id, f.state);
  }
  return lots.map((lot) => ({
    lotId: lot.id,
    ...deriveLotStatus(
      lot,
      worst.get(lot.id),
      runs.filter((r) => r.lotIds.includes(lot.id)),
      recoveryRuns,
    ),
  }));
}

export type ControlVerdict = 'CONFIRMED_BAD' | 'CLEARED' | 'INCONCLUSIVE';

export interface ControlResult {
  /** Outcome of the run with the suspect lot. */
  suspectOutcome: Outcome;
  /** Outcome of the side-by-side run with a known-good lot of the same reagent. */
  comparisonOutcome: Outcome;
}

export interface ControlDecision {
  verdict: ControlVerdict;
  status: LotStatus;
  changed: boolean;
  reason: string;
}

/** Reads a crossover check: the suspect lot and a comparison lot, same analyzer, same day. */
export function applyControl(current: LotStatus, result: ControlResult): ControlDecision {
  const s = result.suspectOutcome;
  const c = result.comparisonOutcome;
  let verdict: ControlVerdict;
  let reason: string;
  if (s === 'FAILED' && c === 'WORKED') {
    verdict = 'CONFIRMED_BAD';
    reason = 'It failed side by side with a comparison lot that passed, on the same analyzer on the same day.';
  } else if (s === 'WORKED' && c === 'WORKED') {
    verdict = 'CLEARED';
    reason = 'It passed side by side with a comparison lot that also passed, so the problem is somewhere else.';
  } else if (s === 'FAILED' && c === 'FAILED') {
    verdict = 'INCONCLUSIVE';
    reason = 'Both failed, so the cause is something they share: the analyzer, the procedure or another material.';
  } else if (s === 'WORKED' && c === 'FAILED') {
    verdict = 'INCONCLUSIVE';
    reason = "The comparison lot failed, so this check can't clear anything. Repeat it.";
  } else {
    verdict = 'INCONCLUSIVE';
    reason = "A warning or an invalid run can't settle it. Repeat the crossover check.";
  }
  if (verdict === 'INCONCLUSIVE' || current === 'RETIRED') {
    return { verdict, status: current, changed: false, reason };
  }
  return { verdict, status: verdict, changed: verdict !== current, reason };
}

export type SplitVerdict = 'FIRST' | 'SECOND' | 'BOTH' | 'NEITHER' | 'INCONCLUSIVE';

/**
 * Reads a split check for two confounded factors, e.g. a lot that was always used on one
 * instrument: run the first without the second, and the second without the first.
 */
export function applySplitControl(
  labels: { first: string; second: string },
  result: { firstWithoutSecond: Outcome; secondWithoutFirst: Outcome },
): { verdict: SplitVerdict; reason: string } {
  const a = result.firstWithoutSecond;
  const b = result.secondWithoutFirst;
  if (a === 'FAILED' && b === 'WORKED') {
    return { verdict: 'FIRST', reason: `${labels.first} failed on its own, and ${labels.second} passed without it. It's ${labels.first}.` };
  }
  if (a === 'WORKED' && b === 'FAILED') {
    return { verdict: 'SECOND', reason: `${labels.second} failed on its own, and ${labels.first} passed without it. It's ${labels.second}.` };
  }
  if (a === 'FAILED' && b === 'FAILED') {
    return { verdict: 'BOTH', reason: `Both failed on their own. Check ${labels.first} and ${labels.second} separately, or look for something else they share.` };
  }
  if (a === 'WORKED' && b === 'WORKED') {
    return { verdict: 'NEITHER', reason: `Both passed on their own. The failures came from the combination, or from something else at the time.` };
  }
  return { verdict: 'INCONCLUSIVE', reason: "A warning or an invalid run can't settle it. Repeat the split check." };
}
