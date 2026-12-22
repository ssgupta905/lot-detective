import { describeFailures, percent, plainOdds } from './stats';
import type {
  AnalysisState,
  AssayAnalysis,
  Catalog,
  FactorRef,
  FactorStats,
  LotStatus,
  MaterialKind,
} from './types';

/** What each kind of material is called in the lot register. */
export const MATERIAL_KIND_LABELS: Record<MaterialKind, string> = {
  REAGENT: 'Reagent',
  CALIBRATOR: 'Calibrator',
  CONTROL: 'Control',
  OTHER: 'Other',
};

/**
 * Closes the "How we know" section. QC runs on the same analyzer within days of each
 * other share shifts, calibrations and operators, so the independence that Fisher's
 * exact test assumes does not hold exactly. The app says so rather than implying its
 * odds are a proof.
 */
export const ODDS_CAVEAT =
  'These odds treat runs as independent. QC runs close in time often aren’t, so read the odds as a guide. The crossover check settles it.';

/** "lot 24-117", "Chemistry analyzer B", "Troponin QC v4": for use inside a sentence. */
export function factorName(ref: FactorRef, catalog: Catalog): string {
  if (ref.type === 'lot') return `lot ${catalog.lots.find((l) => l.id === ref.id)?.lotNo ?? ref.id}`;
  if (ref.type === 'instrument') return catalog.instruments.find((i) => i.id === ref.id)?.name ?? ref.id;
  const p = catalog.protocols.find((x) => x.id === ref.id);
  return p ? `${p.name} ${p.version}` : ref.id;
}

/** "Lot 24-117 · hs-Troponin I reagent": for card titles. */
export function factorTitle(ref: FactorRef, catalog: Catalog): string {
  if (ref.type === 'lot') {
    const lot = catalog.lots.find((l) => l.id === ref.id);
    const reagent = lot ? catalog.reagents.find((r) => r.id === lot.reagentId) : undefined;
    const base = `Lot ${lot?.lotNo ?? ref.id}`;
    return reagent ? `${base} · ${reagent.name}` : base;
  }
  const name = factorName(ref, catalog);
  return ref.type === 'protocol' ? `Procedure: ${name}` : name;
}

/** The kind of material a lot belongs to, when the wording depends on it. */
function kindOfLot(ref: FactorRef, catalog: Catalog): MaterialKind | undefined {
  if (ref.type !== 'lot') return undefined;
  const lot = catalog.lots.find((l) => l.id === ref.id);
  if (!lot) return undefined;
  return catalog.reagents.find((r) => r.id === lot.reagentId)?.kind;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export interface Explanation {
  title: string;
  state: AnalysisState;
  lines: string[];
}

/**
 * Plain-language evidence for one factor. Every sentence is computed from the numbers, so the
 * UI and the Rovo agent can show it as-is; the agent may rephrase but never adds evidence.
 *
 * A pattern here makes a lot a suspect, never a verdict: only a crossover check that a
 * person records confirms or clears it.
 */
export function explainFactor(
  stats: FactorStats,
  analysis: Pick<AssayAnalysis, 'testedFactors'>,
  catalog: Catalog,
  extras: { failuresToSuspect?: number | null } = {},
): Explanation {
  const name = factorName(stats.factor, catalog);
  const lines: string[] = [];
  if (!stats.testable) {
    lines.push('Used in every QC run of this test in the window, so there is nothing to compare it with.');
    return { title: factorTitle(stats.factor, catalog), state: stats.state, lines };
  }
  const others = `${stats.runsWithout} other QC run${stats.runsWithout === 1 ? '' : 's'}`;
  lines.push(
    `${describeFailures(stats.failsWith, stats.runsWith, stats.partialsWith)} with ${name} (${percent(stats.rateWith)}), against ${percent(stats.rateWithout)} in the ${others}.`,
  );
  if (stats.partialsWith > 0) lines.push('Runs accepted with a warning count as half a failure in these rates.');
  if (stats.adjustedFor.length > 0) {
    lines.push(
      `Compared after setting aside runs with ${joinNames(stats.adjustedFor.map((f) => factorName(f, catalog)))}, already a suspect.`,
    );
  }
  if (stats.state === 'CLEAR') {
    lines.push(
      stats.rateWith <= stats.rateWithout
        ? `Nothing against this lot in ${stats.runsWith} run${stats.runsWith === 1 ? '' : 's'}.`
        : 'A small gap, within what chance explains.',
    );
    return { title: factorTitle(stats.factor, catalog), state: stats.state, lines };
  }
  if (stats.qValue < 0.2) {
    lines.push(
      `Odds of a gap this big by chance, allowing for the ${analysis.testedFactors} things checked: ${plainOdds(stats.qValue)}.`,
    );
  } else {
    lines.push('With this few runs, a gap this big could still be chance.');
  }
  for (const s of stats.strata) {
    const total = s.withBoth.runs + s.withoutOther.runs;
    lines.push(
      `${capitalise(factorName(s.by, catalog))} was used in ${s.withBoth.runs} of these ${total} QC runs, so the numbers can’t tell them apart yet. A split check can.`,
    );
  }
  if (stats.state === 'WATCH') {
    const k = extras.failuresToSuspect;
    if (k === undefined) lines.push('Needs more QC runs before it can be called a suspect.');
    else if (k === null) lines.push('Needs more QC runs, including passes elsewhere, before it can be called a suspect.');
    else if (k > 0) lines.push(`${k === 1 ? 'One more failed QC run' : `${k} more failed QC runs`} with ${name} would make it a suspect.`);
  }
  return { title: factorTitle(stats.factor, catalog), state: stats.state, lines };
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function alternativeFor(ref: FactorRef, analysis: AssayAnalysis, catalog: Catalog): FactorRef | undefined {
  const clear = analysis.factors.filter((f) => f.state === 'CLEAR' && f.testable && f.factor.type === ref.type && f.factor.id !== ref.id);
  if (ref.type === 'lot') {
    const reagentId = catalog.lots.find((l) => l.id === ref.id)?.reagentId;
    const sameReagent = clear.find((f) => catalog.lots.find((l) => l.id === f.factor.id)?.reagentId === reagentId);
    return sameReagent?.factor;
  }
  return clear[0]?.factor;
}

/**
 * The crossover check that would settle a suspect, or null if there is nothing to
 * compare with. The design only: a person creates and records the run.
 */
export function suggestControl(stats: FactorStats, analysis: AssayAnalysis, catalog: Catalog): string | null {
  const name = (f: FactorRef) => factorName(f, catalog);
  const bare = (f: FactorRef) => name(f).replace(/^lot /, '');
  const other = stats.confoundedWith[0];
  if (other) {
    const altA = alternativeFor(stats.factor, analysis, catalog);
    const altB = alternativeFor(other, analysis, catalog);
    // A lot confounded with an analyzer is the demo's creatinine story: swap them over.
    if (stats.factor.type === 'lot' && other.type === 'instrument' && altA) {
      return `Split them: run ${name(stats.factor)} on ${name(altB ?? other)}, and ${name(altA)} on ${name(other)}, on the same day with the same control material.`;
    }
    if (altA && altB) {
      return `Split them: run ${name(stats.factor)} with ${name(altB)}, and ${name(altA)} with ${name(other)}, on the same day with the same control material.`;
    }
    return `Split them: run ${name(stats.factor)} without ${name(other)}, and ${name(other)} without ${name(stats.factor)}, on the same day with the same control material.`;
  }
  const alt = alternativeFor(stats.factor, analysis, catalog);
  if (!alt) return null;
  if (kindOfLot(stats.factor, catalog) === 'CONTROL') {
    return `Run control lots ${bare(stats.factor)} and ${bare(alt)} side by side on the same analyzer, with the same reagent lot, on the same day.`;
  }
  if (stats.factor.type === 'lot') {
    return `Run the same control material side by side on the same analyzer on the same day: once with ${name(stats.factor)}, once with ${name(alt)}. Add patient samples if your procedure calls for them.`;
  }
  return `Run the same control material side by side on the same day: once with ${name(stats.factor)}, once with ${name(alt)}. Keep everything else the same.`;
}

/** Lozenge appearance and sentence-case label for each lot status (ADS Lozenge appearances). */
export const LOT_STATUS_LOZENGE: Record<LotStatus, { label: string; appearance: 'default' | 'inprogress' | 'moved' | 'new' | 'removed' | 'success'; bold?: boolean }> = {
  IN_USE: { label: 'In use', appearance: 'default' },
  WATCH: { label: 'Watch', appearance: 'moved' },
  SUSPECT: { label: 'Suspect', appearance: 'removed' },
  QUARANTINED: { label: 'Quarantined', appearance: 'removed', bold: true },
  CONFIRMED_BAD: { label: 'Confirmed bad', appearance: 'removed', bold: true },
  CLEARED: { label: 'Cleared', appearance: 'success' },
  RETIRED: { label: 'Retired', appearance: 'default' },
};

/** What a recorded crossover or split check showed, in words rather than enum names. */
export const VERDICT_LABELS: Record<string, string> = {
  CONFIRMED_BAD: 'Confirmed bad',
  CLEARED: 'Cleared',
  INCONCLUSIVE: 'Didn’t settle it, so the check is repeated',
  FIRST: 'The lot, not the analyzer',
  SECOND: 'The analyzer, not the lot',
  BOTH: 'Both of them',
  NEITHER: 'Neither of them',
};

export const ANALYSIS_STATE_LOZENGE: Record<AnalysisState, { label: string; appearance: 'default' | 'moved' | 'removed' }> = {
  CLEAR: { label: 'Nothing flagged', appearance: 'default' },
  WATCH: { label: 'Watch', appearance: 'moved' },
  SUSPECT: { label: 'Suspect', appearance: 'removed' },
};
