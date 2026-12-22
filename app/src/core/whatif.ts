import { analyzeAssay, factorKey, hasFactor, resolveOptions } from './analyze';
import { byDateThenKey } from './dates';
import type { AnalysisOptions, AnalysisState, FactorRef, Run } from './types';

/**
 * Builds `count` failed runs that use `factor`, modelled on its most recent run. Other lots,
 * instruments or protocols that are already flagged are left out, so the new runs only add
 * evidence against `factor`. Used for "what if" questions and the demo's Simulate button.
 * Every run is marked `simulated`.
 */
export function syntheticFailures(
  runs: readonly Run[],
  factor: FactorRef,
  assay: string,
  count: number,
  options: AnalysisOptions,
  keyPrefix = 'SIM',
): Run[] {
  const o = resolveOptions(options);
  const states = new Map<string, AnalysisState>(
    analyzeAssay(runs, assay, o).factors.map((f) => [factorKey(f.factor), f.state]),
  );
  const flagged = (ref: FactorRef) => {
    const s = states.get(factorKey(ref));
    return (s === 'WATCH' || s === 'SUSPECT') && factorKey(ref) !== factorKey(factor);
  };
  const template = runs
    .filter((r) => r.assay === assay && r.date <= o.asOf && hasFactor(r, factor))
    .sort(byDateThenKey)
    .at(-1);

  const lotIds = (template?.lotIds ?? []).filter((id) => !flagged({ type: 'lot', id }));
  if (factor.type === 'lot' && !lotIds.includes(factor.id)) lotIds.push(factor.id);
  const pick = (type: 'instrument' | 'protocol', current?: string): string | undefined => {
    if (factor.type === type) return factor.id;
    return current && !flagged({ type, id: current }) ? current : undefined;
  };
  const instrumentId = pick('instrument', template?.instrumentId);
  const protocolId = pick('protocol', template?.protocolId);

  const taken = new Set(runs.map((r) => r.key));
  const out: Run[] = [];
  let n = 1;
  while (out.length < count) {
    const key = `${keyPrefix}-${n++}`;
    if (taken.has(key)) continue;
    const run: Run = { key, assay, date: o.asOf, lotIds: [...lotIds], outcome: 'FAILED', simulated: true };
    if (instrumentId) run.instrumentId = instrumentId;
    if (protocolId) run.protocolId = protocolId;
    out.push(run);
  }
  return out;
}

/**
 * How many more failed runs with `factor` would make it a SUSPECT (0 if it already is),
 * or null if even `maxExtra` more wouldn't. Powers "2 more failed runs would make it a suspect".
 */
export function failuresToSuspect(
  runs: readonly Run[],
  factor: FactorRef,
  assay: string,
  options: AnalysisOptions,
  maxExtra = 10,
): number | null {
  const stateOf = (rs: readonly Run[]) =>
    analyzeAssay(rs, assay, options).factors.find((f) => factorKey(f.factor) === factorKey(factor))?.state;
  if (stateOf(runs) === 'SUSPECT') return 0;
  const extra = syntheticFailures(runs, factor, assay, maxExtra, options, 'WHATIF');
  for (let k = 1; k <= maxExtra; k++) {
    if (stateOf([...runs, ...extra.slice(0, k)]) === 'SUSPECT') return k;
  }
  return null;
}
