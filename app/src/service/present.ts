/**
 * Turns the engine's output into the view the frontends render.
 *
 * Every sentence here comes from src/core. This file decides nothing: it looks names
 * up, picks lozenges from the core's tables, and reshapes. If a number appears in the
 * UI it came through here from a FactorStats, so "evidence behind every number" holds.
 */
import { factorKey } from '../core/analyze';
import {
  ANALYSIS_STATE_LOZENGE,
  LOT_STATUS_LOZENGE,
  MATERIAL_KIND_LABELS,
  VERDICT_LABELS,
  explainFactor,
  factorName,
  factorTitle,
  suggestControl,
} from '../core/explain';
import { ANALYSIS_DEFAULTS } from '../core/analyze';
import { AssayAnalysis, Catalog, FactorStats, Lot } from '../core/types';
import { suggestAlternatives } from '../core/warnings';
import { failuresToSuspect } from '../core/whatif';
import { InvestigationRef, LotView, OptionView, RegisterView, SuspectView, SuspectsView } from '../view';
import { LabState } from './state';

export const lotView = (
  lot: Lot,
  state: LabState,
  investigations: readonly InvestigationRef2[] = [],
): LotView => {
  const material = state.catalog.reagents.find(
    (candidate) => candidate.id === lot.reagentId,
  );

  return {
    id: lot.id,
    lotNo: lot.lotNo,
    materialId: lot.reagentId,
    material: material?.name ?? 'Unknown material',
    kind: material?.kind ?? 'OTHER',
    manufacturer: material?.vendor ?? '',
    catalogNo: material?.catalogNo ?? '',
    received: lot.received ?? null,
    expiry: lot.expiry ?? null,
    status: lot.status,
    statusLozenge: LOT_STATUS_LOZENGE[lot.status],
    statusReason: state.reasons.get(lot.id) ?? null,
    runs: state.usage.get(lot.id)?.runs ?? 0,
    demo: state.demoLotIds.has(lot.id),
    source: state.demoLotIds.has(lot.id)
      ? 'Demo data'
      : state.importedLotIds.has(lot.id)
        ? 'Imported'
        : 'Logged',
    investigation:
      investigations.find((candidate) => candidate.lotId === lot.id)?.ref ?? null,
  };
};

/** An investigation paired with the lot it belongs to, as the presenter receives them. */
export interface InvestigationRef2 {
  lotId: string;
  ref: InvestigationRef;
}

export const analyzerOptions = (catalog: Catalog): OptionView[] =>
  catalog.instruments.map((instrument) => ({
    id: instrument.id,
    label: instrument.name,
  }));

export const procedureOptions = (
  catalog: Catalog,
): (OptionView & { assay: string })[] =>
  catalog.protocols.map((protocol) => ({
    id: protocol.id,
    label: `${protocol.name} ${protocol.version}`,
    assay: protocol.assay,
  }));

/** Every test the laboratory has logged, plus any a procedure names. */
export const testNames = (state: LabState): string[] => {
  const names = new Set<string>();
  for (const run of state.runs) names.add(run.assay);
  for (const protocol of state.catalog.protocols) names.add(protocol.assay);
  return [...names].filter((name) => name !== '').sort();
};

const countsOf = (counts: { runs: number; fails: number }) => ({
  runs: counts.runs,
  fails: counts.fails,
});

export interface DecidedCheck {
  factorType: string;
  factorId: string;
  verdict: string;
  decidedOn: string | null;
  comparisonLotNo: string | null;
  suspectOutcome: string | null;
  comparisonOutcome: string | null;
}

/**
 * "it failed side by side with lot 24-089, which passed, on the same analyzer on the
 * same day". Built here, from the recorded check, rather than stored: a check recorded
 * before this wording existed still reads correctly.
 */
export const decidedSentence = (check: DecidedCheck): string => {
  const comparison =
    check.comparisonLotNo === null ? 'the comparison lot' : `lot ${check.comparisonLotNo}`;
  const sameDay = 'on the same analyzer on the same day';
  if (check.verdict === 'CONFIRMED_BAD') {
    return `it failed side by side with ${comparison}, which passed, ${sameDay}`;
  }
  if (check.verdict === 'CLEARED') {
    return `it passed side by side with ${comparison}, which also passed, ${sameDay}`;
  }
  if (check.verdict === 'FIRST') return 'the lot failed where the analyzer did not';
  if (check.verdict === 'SECOND') return 'the analyzer failed where the lot did not';
  if (check.verdict === 'BOTH') return 'both failed on their own';
  if (check.verdict === 'NEITHER') return 'neither failed on its own';
  return 'the check did not settle it';
};

export const suspectView = (
  stats: FactorStats,
  state: LabState,
  decidedChecks: readonly DecidedCheck[] = [],
  investigations: readonly InvestigationRef2[] = [],
): SuspectView => {
  const analysis =
    state.analyses.find((candidate) => candidate.assay === stats.assay) ??
    ({ assay: stats.assay, testedFactors: 0, factors: [] } as unknown as AssayAnalysis);
  const toSuspect =
    stats.state === 'WATCH'
      ? failuresToSuspect(state.runs, stats.factor, stats.assay, { asOf: state.asOf })
      : undefined;
  const explanation = explainFactor(stats, analysis, state.catalog, {
    failuresToSuspect: toSuspect,
  });
  const lot =
    stats.factor.type === 'lot'
      ? state.catalog.lots.find((candidate) => candidate.id === stats.factor.id)
      : undefined;
  const evidenceRuns = state.runs.filter((run) => stats.runKeys.includes(run.key));
  const decided = decidedChecks.find(
    (check) =>
      check.factorType === stats.factor.type && check.factorId === stats.factor.id,
  );

  return {
    factorType: stats.factor.type,
    factorId: stats.factor.id,
    factorKey: factorKey(stats.factor),
    assay: stats.assay,
    title: factorTitle(stats.factor, state.catalog),
    name: factorName(stats.factor, state.catalog),
    state: stats.state,
    stateLozenge: ANALYSIS_STATE_LOZENGE[stats.state],
    lines: explanation.lines,
    runsWith: stats.runsWith,
    failsWith: stats.failsWith,
    partialsWith: stats.partialsWith,
    rateWith: stats.rateWith,
    runsWithout: stats.runsWithout,
    failsWithout: stats.failsWithout,
    rateWithout: stats.rateWithout,
    pValue: stats.pValue,
    qValue: stats.qValue,
    testedFactors: analysis.testedFactors,
    testable: stats.testable,
    runKeys: stats.runKeys,
    confoundedWith: stats.confoundedWith.map((ref) => factorName(ref, state.catalog)),
    strata: stats.strata.map((stratum) => ({
      byName: factorName(stratum.by, state.catalog),
      withBoth: countsOf(stratum.withBoth),
      withoutOther: countsOf(stratum.withoutOther),
      otherWithout: countsOf(stratum.otherWithout),
    })),
    adjustedFor: stats.adjustedFor.map((ref) => factorName(ref, state.catalog)),
    crossover: decided === undefined ? suggestControl(stats, analysis, state.catalog) : null,
    decided:
      decided === undefined
        ? null
        : {
            verdict: decided.verdict,
            label: VERDICT_LABELS[decided.verdict] ?? decided.verdict,
            sentence: decidedSentence(decided),
            on: decided.decidedOn ?? '',
          },
    failuresToSuspect: toSuspect,
    lot: lot === undefined ? null : lotView(lot, state, investigations),
    investigation:
      lot === undefined
        ? null
        : (investigations.find((candidate) => candidate.lotId === lot.id)?.ref ?? null),
    // Offer to put the result on the work item only when there is both a recorded
    // verdict and somewhere to put it.
    crossoverToShare:
      lot !== undefined &&
      decided !== undefined &&
      investigations.some((candidate) => candidate.lotId === lot.id),
    alternatives:
      lot === undefined
        ? []
        : suggestAlternatives(lot.id, state.catalog, state.usage, state.asOf),
    demoRuns: evidenceRuns.filter((run) => run.demo === true).length,
    simulatedRuns: evidenceRuns.filter((run) => run.simulated === true).length,
  };
};

export const suspectsView = (
  state: LabState,
  oddsCaveat: string,
  decidedChecks: readonly DecidedCheck[] = [],
  partialLoad: { created: number; total: number } | null = null,
  investigations: readonly InvestigationRef2[] = [],
): SuspectsView => ({
  asOf: state.asOf,
  suspects: state.board.map((stats) =>
    suspectView(stats, state, decidedChecks, investigations),
  ),
  totalRuns: state.runs.length,
  countedRuns: state.analyses.reduce((sum, analysis) => sum + analysis.totalRuns, 0),
  invalidRuns: state.runs.filter((run) => run.outcome === 'INCONCLUSIVE').length,
  testsExamined: state.analyses.map((analysis) => ({
    assay: analysis.assay,
    runs: analysis.totalRuns,
    failureRate: analysis.baselineRate,
  })),
  windowDays: ANALYSIS_DEFAULTS.windowDays,
  oddsCaveat,
  registerEmpty: state.catalog.lots.length === 0,
  partialLoad,
});

export const registerView = (
  state: LabState,
  warnings: RegisterView['warnings'],
  decidedChecks: readonly DecidedCheck[] = [],
  investigations: readonly InvestigationRef2[] = [],
): RegisterView => ({
  materials: state.catalog.reagents.map((material) => ({
    id: material.id,
    name: material.name,
    kind: material.kind,
    kindLabel: MATERIAL_KIND_LABELS[material.kind],
    manufacturer: material.vendor,
    catalogNo: material.catalogNo,
    lots: state.catalog.lots
      .filter((lot) => lot.reagentId === material.id)
      .map((lot) => {
        const view = lotView(lot, state, investigations);
        // A check recorded before the wording changed still reads correctly, because
        // the sentence is built now rather than read back from the row.
        const decided = decidedChecks.find(
          (check) => check.factorType === 'lot' && check.factorId === lot.id,
        );
        return decided === undefined
          ? view
          : {
              ...view,
              statusReason: `${decidedSentence(decided).charAt(0).toUpperCase()}${decidedSentence(decided).slice(1)}.`,
            };
      }),
  })),
  analyzers: analyzerOptions(state.catalog),
  procedures: procedureOptions(state.catalog),
  warnings,
  asOf: state.asOf,
});
