/**
 * Lab Detective's actions. Each one reads the same state as the UI and returns facts,
 * never prose and never a judgement. The agent turns them into sentences; the numbers
 * come from src/core.
 *
 * Every result carries `note`, repeating the rules that matter most, so the agent is
 * reminded on every call: people are never suspects, a suspect is not a verdict, and
 * the app holds no patient data.
 */
import { ODDS_CAVEAT, factorName } from '../core/explain';
import { readableDate } from '../core/dates';
import { methodsParagraph, supplierReportFacts } from '../core/facts';
import { ANALYSIS_DEFAULTS } from '../core/analyze';
import { suspectView } from '../service/present';
import { liveInvestigations, openInvestigation } from '../service/investigations';
import { LabState, controlsFor, findFactors, findLot, loadState } from '../service/state';
import { SuspectView } from '../view';

const NOTE =
  'Lot Detective examines materials, analyzers and procedure versions only. It never treats a person as a cause, and it holds no patient data. A statistical pattern makes a lot a suspect, not a verdict: only a crossover check recorded by a person confirms or clears it.';

const notFound = (query: string, state: LabState) => ({
  found: false as const,
  query,
  note: NOTE,
  suspects: state.board.map((stats) => ({
    factor: `${stats.factor.type}:${stats.factor.id}`,
    name: factorName(stats.factor, state.catalog),
    assay: stats.assay,
  })),
  message:
    state.board.length === 0
      ? `Nothing is flagged at the moment, so there is no suspect called "${query}".`
      : `No suspect matches "${query}". The flagged factors are listed in \`suspects\`.`,
});

const ambiguous = (query: string, matches: SuspectView[]) => ({
  found: false as const,
  query,
  note: NOTE,
  message: `"${query}" matches more than one factor. Ask which one, or pass the factor id.`,
  candidates: matches.map((match) => ({
    factor: match.factorKey,
    title: match.title,
    assay: match.assay,
    state: match.state,
  })),
});

/** Resolve a factor the caller named, or explain why it could not be resolved. */
const resolveFactor = async (
  factor: string,
  assay: string | undefined,
): Promise<
  | { ok: true; state: LabState; view: SuspectView }
  | { ok: false; payload: ReturnType<typeof notFound> | ReturnType<typeof ambiguous> }
> => {
  const state = await loadState();
  const matches = findFactors(state, factor, assay);
  if (matches.length === 0) return { ok: false, payload: notFound(factor, state) };
  const refs = (await liveInvestigations()).map((investigation) => ({
    lotId: investigation.lotId,
    ref: {
      issueKey: investigation.issueKey,
      status: investigation.status,
      statusCategory: investigation.statusCategory,
      closed: investigation.closed,
    },
  }));
  const views = matches.map((stats) => suspectView(stats, state, [], refs));
  if (views.length > 1) {
    const flagged = views.filter((view) => view.state !== 'CLEAR');
    if (flagged.length !== 1) {
      return { ok: false, payload: ambiguous(factor, views) };
    }
    return { ok: true, state, view: flagged[0] as SuspectView };
  }
  return { ok: true, state, view: views[0] as SuspectView };
};

const asText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/* ------------------------------------------------------------- list-suspects */

export const listSuspects = async (payload: unknown) => {
  const assay = asText((payload as { assay?: string })?.assay);
  const state = await loadState();
  const refs = (await liveInvestigations()).map((investigation) => ({
    lotId: investigation.lotId,
    ref: {
      issueKey: investigation.issueKey,
      status: investigation.status,
      statusCategory: investigation.statusCategory,
      closed: investigation.closed,
    },
  }));
  const all = state.board.map((stats) => suspectView(stats, state, [], refs));
  const suspects =
    assay === undefined
      ? all
      : all.filter((view) => view.assay.toLowerCase() === assay.toLowerCase());

  return {
    note: NOTE,
    oddsCaveat: ODDS_CAVEAT,
    test: assay ?? null,
    windowDays: ANALYSIS_DEFAULTS.windowDays,
    asOfReadable: readableDate(state.asOf),
    qcRunsExamined: state.runs.length,
    testsExamined: state.analyses.map((analysis) => ({
      test: analysis.assay,
      qcRuns: analysis.totalRuns,
      baselineFailureRate: analysis.baselineRate,
    })),
    suspects: suspects.map((view) => ({
      factor: view.factorKey,
      kind: view.factorType,
      title: view.title,
      test: view.assay,
      state: view.state,
      qcRunsWith: view.runsWith,
      failedWith: view.failsWith,
      failureRateWith: view.rateWith,
      qcRunsWithout: view.runsWithout,
      failureRateWithout: view.rateWithout,
      pValue: view.pValue,
      qValue: view.qValue,
      plainEvidence: view.lines,
      cannotSeparateFrom: view.confoundedWith,
      workItems: view.runKeys,
      lotStatus: view.lot?.status ?? null,
      investigation: view.investigation?.issueKey ?? null,
      demoQcRuns: view.demoRuns,
      simulatedQcRuns: view.simulatedRuns,
    })),
    message:
      suspects.length === 0
        ? `Nothing stands out in the lot register${assay === undefined ? '' : ` for ${assay}`}. ${state.runs.length} QC runs were examined over the last ${ANALYSIS_DEFAULTS.windowDays} days.`
        : `${suspects.length} factor${suspects.length === 1 ? '' : 's'} flagged.`,
  };
};

/* ----------------------------------------------------------- explain-suspect */

export const explainSuspect = async (payload: unknown) => {
  const input = (payload ?? {}) as { factor?: string; assay?: string };
  const factor = asText(input.factor);
  if (factor === undefined) {
    return { found: false, note: NOTE, message: 'Say which suspect to explain.' };
  }
  const resolved = await resolveFactor(factor, asText(input.assay));
  if (!resolved.ok) return resolved.payload;
  const { view, state } = resolved;
  const controls = await controlsFor({ type: view.factorType, id: view.factorId });

  return {
    found: true,
    note: NOTE,
    oddsCaveat: ODDS_CAVEAT,
    factor: view.factorKey,
    title: view.title,
    test: view.assay,
    state: view.state,
    plainEvidence: view.lines,
    counts: {
      qcRunsWith: view.runsWith,
      failedWith: view.failsWith,
      warningsWith: view.partialsWith,
      failureRateWith: view.rateWith,
      qcRunsWithout: view.runsWithout,
      failedWithout: view.failsWithout,
      failureRateWithout: view.rateWithout,
    },
    statistics: {
      pValue: view.pValue,
      qValue: view.qValue,
      factorsChecked: view.testedFactors,
      testable: view.testable,
      adjustedFor: view.adjustedFor,
    },
    cannotSeparateFrom: view.confoundedWith,
    splitCounts: view.strata,
    workItems: view.runKeys,
    crossoverCheck: view.crossover,
    investigation: view.investigation?.issueKey ?? null,
    investigationStatus: view.investigation?.status ?? null,
    crossoverChecksRecorded: controls.map((control) => ({
      plan: control.plan,
      suspectOutcome: control.suspectOutcome,
      comparisonOutcome: control.comparisonOutcome,
      verdict: control.verdict,
      decidedOn: control.decidedOn,
      // The agent repeats whatever date it is given, so it is given the readable one
      // as well, and the prompt tells it which to use.
      decidedOnReadable: readableDate(control.decidedOn),
    })),
    lotsWithNothingAgainstThem: view.alternatives,
    failedQcRunsNeededToBecomeSuspect: view.failuresToSuspect ?? null,
    demoQcRuns: view.demoRuns,
    simulatedQcRuns: view.simulatedRuns,
    totalQcRunsExamined: state.runs.length,
  };
};

/* ------------------------------------------------------------- plan-crossover */

export const planCrossover = async (payload: unknown) => {
  const input = (payload ?? {}) as { factor?: string; assay?: string };
  const factor = asText(input.factor);
  if (factor === undefined) {
    return {
      found: false,
      note: NOTE,
      message: 'Say which suspect the crossover check is for.',
    };
  }
  const resolved = await resolveFactor(factor, asText(input.assay));
  if (!resolved.ok) return resolved.payload;
  const { view } = resolved;

  return {
    found: true,
    note: NOTE,
    factor: view.factorKey,
    title: view.title,
    test: view.assay,
    state: view.state,
    design: view.crossover,
    designAvailable: view.crossover !== null,
    cannotSeparateFrom: view.confoundedWith,
    lotsWithNothingAgainstThem: view.alternatives,
    howToRead: [
      'Suspect lot failed and the comparison lot passed: the lot is confirmed bad.',
      'Both passed: the lot is cleared.',
      'Anything else: inconclusive, so repeat the check.',
    ],
    whoActs:
      'Lot Detective returns the design only. A person creates the QC runs, performs them under the laboratory’s own procedures, and records the result.',
    message:
      view.crossover === null
        ? 'There is no comparison lot with nothing against it, so a crossover check cannot be designed yet.'
        : 'Design returned. A person creates and records the runs.',
  };
};

/* ------------------------------------------------------ draft-supplier-report */

export const supplierReport = async (payload: unknown) => {
  const lotQuery = asText((payload as { lot?: string })?.lot);
  if (lotQuery === undefined) {
    return { found: false, note: NOTE, message: 'Say which lot the complaint is about.' };
  }
  const state = await loadState();
  const lot = findLot(state.catalog, lotQuery);
  if (lot === undefined) {
    return {
      found: false,
      note: NOTE,
      message: `No lot called "${lotQuery}" is in the lot register.`,
      lots: state.catalog.lots.map((candidate) => candidate.lotNo),
    };
  }
  const stats = state.board.find(
    (candidate) => candidate.factor.type === 'lot' && candidate.factor.id === lot.id,
  );
  const view = stats === undefined ? null : suspectView(stats, state);
  const comparison = view?.alternatives[0]?.lotId;
  const controls = await controlsFor({ type: 'lot', id: lot.id });
  const decided = controls.find((control) => control.verdict !== null);

  const facts = supplierReportFacts(lot.id, state.catalog, state.runs, {
    ...(comparison !== undefined ? { comparisonLotId: comparison } : {}),
    ...(decided?.suspectOutcome && decided.comparisonOutcome
      ? {
          control: {
            suspectOutcome: decided.suspectOutcome,
            comparisonOutcome: decided.comparisonOutcome,
            ...(decided.comparisonLotId !== null
              ? {
                  comparisonLotNo:
                    state.catalog.lots.find(
                      (candidate) => candidate.id === decided.comparisonLotId,
                    )?.lotNo ?? decided.comparisonLotId,
                }
              : {}),
          },
        }
      : {}),
  });

  return {
    found: facts !== null,
    note: NOTE,
    facts,
    datesReadable:
      facts === null
        ? null
        : {
            received: readableDate(facts.received),
            expiry: readableDate(facts.expiry),
            firstUsed: readableDate(facts.firstUsed),
            lastUsed: readableDate(facts.lastUsed),
          },
    plainEvidence: view?.lines ?? [],
    workItems: view?.runKeys ?? [],
    simulatedRunsExcluded: state.runs.filter(
      (run) => run.simulated === true && run.lotIds.includes(lot.id),
    ).length,
    whoActs:
      'These are facts only. Lot Detective never contacts a manufacturer or supplier. A person reviews the draft and decides whether to send it.',
    message:
      facts === null
        ? `Lot ${lotQuery} is in the register but has no QC runs recorded against it.`
        : `Facts for lot ${facts.lotNo} of ${facts.reagent}.`,
  };
};

/* ---------------------------------------------------------- open-investigation */

/**
 * The only action that writes. Rovo asks the person to confirm a CREATE action before
 * it runs, so the confirmation is what authorises it; the name and description above
 * are written to say plainly what will be made.
 */
export const openInvestigationAction = async (payload: unknown) => {
  const input = (payload ?? {}) as { lot?: string; spaceKey?: string };
  const lotQuery = asText(input.lot);
  if (lotQuery === undefined) {
    return { ok: false, note: NOTE, message: 'Say which lot to investigate.' };
  }
  const state = await loadState();
  const lot = findLot(state.catalog, lotQuery);
  if (lot === undefined) {
    return {
      ok: false,
      note: NOTE,
      message: `No lot called "${lotQuery}" is in the lot register.`,
    };
  }
  const result = await openInvestigation({
    lotId: lot.id,
    spaceKey: asText(input.spaceKey) ?? null,
  });
  return {
    ok: result.ok,
    note: NOTE,
    created: result.created,
    workItem: result.issueKey,
    message: result.detail,
    whoActs:
      'The work item is created as the person who confirmed this action, and they are its reporter. Lot Detective changes nothing else.',
  };
};

/* ------------------------------------------------------- traceability-record */

export const traceabilityRecord = async (payload: unknown) => {
  const raw = asText((payload as { runKeys?: string })?.runKeys);
  if (raw === undefined) {
    return {
      found: false,
      note: NOTE,
      message: 'Give the work item keys of the QC runs, separated by commas.',
    };
  }
  const keys = raw
    .split(/[,\s]+/)
    .map((key) => key.trim().toUpperCase())
    .filter((key) => key !== '');
  const state = await loadState();
  const known = state.runs.filter((run) => keys.includes(run.key.toUpperCase()));
  const simulated = known.filter((run) => run.simulated === true).map((run) => run.key);
  const record = methodsParagraph(
    known.map((run) => run.key),
    state.runs,
    state.catalog,
  );

  return {
    found: record !== '',
    note: NOTE,
    requested: keys,
    matched: known.map((run) => run.key),
    unknown: keys.filter(
      (key) => !known.some((run) => run.key.toUpperCase() === key),
    ),
    simulatedExcluded: simulated,
    record,
    message:
      record === ''
        ? 'None of those work items has a QC run Lot Detective can describe.'
        : simulated.length > 0
          ? `Record written. ${simulated.length} simulated run${simulated.length === 1 ? ' was' : 's were'} left out, because no such QC run was performed.`
          : 'Record written.',
  };
};
