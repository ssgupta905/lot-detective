import { addDays, byDateThenKey } from './dates';
import { benjaminiHochberg, fisherGreater } from './stats';
import type {
  AnalysisOptions,
  AnalysisState,
  AssayAnalysis,
  Counts,
  FactorRef,
  FactorStats,
  Run,
  Stratum,
} from './types';

export const ANALYSIS_DEFAULTS: Readonly<Omit<Required<AnalysisOptions>, 'asOf'>> = {
  windowDays: 90,
  minRunsWatch: 3,
  minRunsSuspect: 4,
  minEffect: 0.25,
  alpha: 0.05,
  confoundShare: 0.8,
};

export type ResolvedOptions = Required<AnalysisOptions>;

export function resolveOptions(options: AnalysisOptions): ResolvedOptions {
  const out: ResolvedOptions = { ...ANALYSIS_DEFAULTS, asOf: options.asOf };
  for (const [k, v] of Object.entries(options)) {
    if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
  }
  return out;
}

export function factorKey(f: FactorRef): string {
  return `${f.type}:${f.id}`;
}

export function sameFactor(a: FactorRef, b: FactorRef): boolean {
  return a.type === b.type && a.id === b.id;
}

/** The factors a run exposes to the analysis. People are deliberately never among them. */
export function factorsOf(run: Run): FactorRef[] {
  const out: FactorRef[] = [...new Set(run.lotIds)].map((id) => ({ type: 'lot' as const, id }));
  if (run.instrumentId) out.push({ type: 'instrument', id: run.instrumentId });
  if (run.protocolId) out.push({ type: 'protocol', id: run.protocolId });
  return out;
}

function hasFactor(run: Run, f: FactorRef): boolean {
  if (f.type === 'lot') return run.lotIds.includes(f.id);
  if (f.type === 'instrument') return run.instrumentId === f.id;
  return run.protocolId === f.id;
}

function failValue(run: Run): number {
  return run.outcome === 'FAILED' ? 1 : run.outcome === 'PARTIAL' ? 0.5 : 0;
}

/** Failure rate with PARTIAL counted as half a failure. NaN for an empty set. */
export function failureRate(runs: readonly Run[]): number {
  if (runs.length === 0) return Number.NaN;
  return runs.reduce((s, r) => s + failValue(r), 0) / runs.length;
}

function countFails(runs: readonly Run[]): number {
  return runs.filter((r) => r.outcome === 'FAILED').length;
}

function counts(runs: readonly Run[]): Counts {
  return { runs: runs.length, fails: countFails(runs) };
}

/** Fisher's test on clear-cut runs only: PARTIAL runs count in rates but not in the test. */
function pFor(withRuns: readonly Run[], withoutRuns: readonly Run[]): number {
  const a = withRuns.filter((r) => r.outcome === 'FAILED').length;
  const b = withRuns.filter((r) => r.outcome === 'WORKED').length;
  const c = withoutRuns.filter((r) => r.outcome === 'FAILED').length;
  const d = withoutRuns.filter((r) => r.outcome === 'WORKED').length;
  return fisherGreater(a, b, c, d);
}

interface Entry {
  ref: FactorRef;
  key: string;
  runs: Run[];
  keys: Set<string>;
}

interface Working {
  entry: Entry;
  withRuns: Run[];
  withoutRuns: Run[];
  setAside: Run[];
  testable: boolean;
  p: number;
  q: number;
  state: AnalysisState;
  adjustedFor: FactorRef[];
}

function measure(entry: Entry, pool: readonly Run[], excluded: ReadonlySet<string>) {
  const withRuns = entry.runs.filter((r) => !excluded.has(r.key));
  const withoutRuns = pool.filter((r) => !entry.keys.has(r.key) && !excluded.has(r.key));
  const testable = withRuns.length > 0 && withoutRuns.length > 0;
  return {
    withRuns,
    withoutRuns,
    testable,
    p: testable ? pFor(withRuns, withoutRuns) : 1,
    setAside: entry.runs.filter((r) => excluded.has(r.key)),
  };
}

function stateFor(w: Working, o: ResolvedOptions): AnalysisState {
  if (!w.testable) return 'CLEAR';
  const effect = failureRate(w.withRuns) - failureRate(w.withoutRuns);
  if (!(effect >= o.minEffect - 1e-12)) return 'CLEAR';
  const n = w.withRuns.length;
  if (n >= o.minRunsSuspect && w.q < o.alpha) return 'SUSPECT';
  if (n >= o.minRunsWatch) return 'WATCH';
  return 'CLEAR';
}

function applyBh(items: Working[]): void {
  const testable = items.filter((w) => w.testable);
  const q = benjaminiHochberg(testable.map((w) => w.p));
  testable.forEach((w, i) => (w.q = q[i] as number));
  items.filter((w) => !w.testable).forEach((w) => (w.q = 1));
}

function shareIn(runs: readonly Run[], keys: ReadonlySet<string>): number {
  if (runs.length === 0) return 0;
  return runs.filter((r) => keys.has(r.key)).length / runs.length;
}

function overlapping(a: Entry, b: Entry, threshold: number): boolean {
  return shareIn(a.runs, b.keys) >= threshold || shareIn(b.runs, a.keys) >= threshold;
}

const STATE_RANK: Record<AnalysisState, number> = { SUSPECT: 0, WATCH: 1, CLEAR: 2 };

/** Runs of one assay that the analysis looks at: inside the window and not INCONCLUSIVE. */
export function runsInWindow(allRuns: readonly Run[], assay: string, options: AnalysisOptions): Run[] {
  const o = resolveOptions(options);
  const start = addDays(o.asOf, -o.windowDays);
  return allRuns.filter((r) => r.assay === assay && r.date >= start && r.date <= o.asOf && r.outcome !== 'INCONCLUSIVE');
}

/**
 * Names suspects for one assay.
 *
 * Pass 1 compares each factor's runs with every other run of the assay (one-sided Fisher's exact
 * test, Benjamini–Hochberg across the factors). Pass 2 re-tests every factor that isn't already a
 * suspect after setting aside the runs of pass-1 suspects, so one bad lot can't hide a second one
 * by inflating the comparison group. Flagged factors that share most of their runs are reported as
 * confounded, with the counts split both ways, instead of being set aside.
 */
export function analyzeAssay(allRuns: readonly Run[], assay: string, options: AnalysisOptions): AssayAnalysis {
  const o = resolveOptions(options);
  const windowStart = addDays(o.asOf, -o.windowDays);
  const runs = runsInWindow(allRuns, assay, o).sort(byDateThenKey);

  const entries = new Map<string, Entry>();
  for (const run of runs) {
    for (const ref of factorsOf(run)) {
      const key = factorKey(ref);
      let e = entries.get(key);
      if (!e) {
        e = { ref, key, runs: [], keys: new Set() };
        entries.set(key, e);
      }
      e.runs.push(run);
      e.keys.add(run.key);
    }
  }
  const sortedEntries = [...entries.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  // Pass 1
  const none = new Set<string>();
  const items: Working[] = sortedEntries.map((entry) => ({
    entry,
    ...measure(entry, runs, none),
    q: 1,
    state: 'CLEAR' as AnalysisState,
    adjustedFor: [],
  }));
  applyBh(items);
  items.forEach((w) => (w.state = stateFor(w, o)));
  const testedFactors = items.filter((w) => w.testable).length;

  // Pass 2: set aside pass-1 suspects for everyone else (unless the two are confounded)
  const pass1 = items.filter((w) => w.state === 'SUSPECT');
  if (pass1.length > 0) {
    const kept = new Map(pass1.map((s) => [s.entry.key, s.q]));
    for (const w of items) {
      if (kept.has(w.entry.key)) continue;
      const aside = pass1.filter((s) => !overlapping(w.entry, s.entry, o.confoundShare));
      if (aside.length === 0) continue;
      const excluded = new Set<string>();
      aside.forEach((s) => s.entry.keys.forEach((k) => excluded.add(k)));
      const adjusted = measure(w.entry, runs, excluded);
      // Only adjust when a comparison group survives; otherwise the pass-1 comparison stands.
      if (!adjusted.testable) continue;
      Object.assign(w, adjusted);
      w.adjustedFor = aside.map((s) => s.entry.ref);
    }
    applyBh(items);
    for (const w of items) {
      const q1 = kept.get(w.entry.key);
      if (q1 !== undefined) {
        w.q = q1;
        w.state = 'SUSPECT';
      } else {
        w.state = stateFor(w, o);
      }
    }
  }

  // Confounding among flagged factors, measured on their full run sets
  const flagged = items.filter((w) => w.state !== 'CLEAR');
  const confounded = new Map<string, FactorRef[]>();
  const strata = new Map<string, Stratum[]>();
  const link = (f: Entry, g: Entry) => {
    confounded.set(f.key, [...(confounded.get(f.key) ?? []), g.ref]);
    strata.set(f.key, [
      ...(strata.get(f.key) ?? []),
      {
        by: g.ref,
        withBoth: counts(f.runs.filter((r) => g.keys.has(r.key))),
        withoutOther: counts(f.runs.filter((r) => !g.keys.has(r.key))),
        otherWithout: counts(g.runs.filter((r) => !f.keys.has(r.key))),
      },
    ]);
  };
  for (let i = 0; i < flagged.length; i++) {
    for (let j = i + 1; j < flagged.length; j++) {
      const f = (flagged[i] as Working).entry;
      const g = (flagged[j] as Working).entry;
      if (!overlapping(f, g, o.confoundShare)) continue;
      link(f, g);
      link(g, f);
    }
  }

  const factors: FactorStats[] = items.map((w) => ({
    factor: w.entry.ref,
    assay,
    runsWith: w.withRuns.length,
    failsWith: countFails(w.withRuns),
    partialsWith: w.withRuns.filter((r) => r.outcome === 'PARTIAL').length,
    rateWith: failureRate(w.withRuns),
    runsWithout: w.withoutRuns.length,
    failsWithout: countFails(w.withoutRuns),
    rateWithout: failureRate(w.withoutRuns),
    pValue: w.p,
    qValue: w.q,
    state: w.state,
    testable: w.testable,
    adjustedFor: w.adjustedFor,
    confoundedWith: confounded.get(w.entry.key) ?? [],
    strata: strata.get(w.entry.key) ?? [],
    runKeys: w.withRuns.map((r) => r.key),
    setAsideRunKeys: w.setAside.map((r) => r.key),
  }));

  factors.sort(
    (x, y) =>
      STATE_RANK[x.state] - STATE_RANK[y.state] ||
      x.qValue - y.qValue ||
      x.pValue - y.pValue ||
      (factorKey(x.factor) < factorKey(y.factor) ? -1 : 1),
  );

  return {
    assay,
    windowStart,
    asOf: o.asOf,
    totalRuns: runs.length,
    testedRuns: runs.filter((r) => r.outcome === 'FAILED' || r.outcome === 'WORKED').length,
    baselineRate: failureRate(runs),
    testedFactors,
    factors,
  };
}

/** Analyses every assay present in the runs, sorted by assay name. */
export function analyzeAll(runs: readonly Run[], options: AnalysisOptions): AssayAnalysis[] {
  const assays = [...new Set(runs.map((r) => r.assay))].sort();
  return assays.map((assay) => analyzeAssay(runs, assay, options));
}

/** Every WATCH or SUSPECT factor across assays, strongest first. */
export function suspectBoard(analyses: readonly AssayAnalysis[]): FactorStats[] {
  return analyses
    .flatMap((a) => a.factors)
    .filter((f) => f.state !== 'CLEAR')
    .sort((x, y) => STATE_RANK[x.state] - STATE_RANK[y.state] || x.qValue - y.qValue);
}

/** Worst analysis state of each lot across assays, with the number of runs it appeared in. */
export function lotUsage(analyses: readonly AssayAnalysis[]): Map<string, { runs: number; state: AnalysisState }> {
  const out = new Map<string, { runs: number; state: AnalysisState }>();
  for (const f of analyses.flatMap((a) => a.factors)) {
    if (f.factor.type !== 'lot') continue;
    const prev = out.get(f.factor.id);
    const runs = f.runKeys.length + f.setAsideRunKeys.length;
    if (!prev) out.set(f.factor.id, { runs, state: f.state });
    else
      out.set(f.factor.id, {
        runs: prev.runs + runs,
        state: STATE_RANK[f.state] < STATE_RANK[prev.state] ? f.state : prev.state,
      });
  }
  return out;
}

export { hasFactor };
