/**
 * The things a person does: add to the lot register, plan and record a crossover
 * check, quarantine a lot, and see the QC runs a lot touched.
 *
 * Every verdict still comes from src/core. This file validates, calls the engine, and
 * writes the result down.
 */
import { makeId, uniqueId } from '../core/ids';
import { applyControl, applySplitControl } from '../core/lifecycle';
import { affectedRuns, methodsParagraph, supplierReportFacts } from '../core/facts';
import { supplierComplaintDraft, traceabilityDraft } from '../core/drafts';
import { suggestAlternatives } from '../core/warnings';
import { factorName, factorTitle, suggestControl } from '../core/explain';
import { normaliseLotNo, normaliseName } from '../core/labrun';
import {
  Instrument,
  Lot,
  LotStatus,
  MaterialKind,
  Outcome,
  Protocol,
  Reagent,
} from '../core/types';
import {
  loadControls,
  recordControlResult,
  saveControl,
  saveInstruments,
  saveLots,
  saveProtocols,
  saveReagents,
  setLotStatus,
} from '../db/repository';
import { decidedSentence } from './present';
import { LabState, loadState, recompute, today } from './state';

const capitalise = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface Added {
  ok: boolean;
  id: string | null;
  detail: string;
}

const fail = (detail: string): Added => ({ ok: false, id: null, detail });

const optionalDate = (value: string | undefined, label: string): string | null | Added => {
  if (value === undefined || value.trim() === '') return null;
  if (!ISO_DATE.test(value.trim())) return fail(`Give the ${label} as YYYY-MM-DD, or leave it empty.`);
  return value.trim();
};

const isAdded = (value: unknown): value is Added =>
  typeof value === 'object' && value !== null && 'ok' in (value as Added);

/* ------------------------------------------------------------ lot register */

export const addMaterial = async (input: {
  name?: string;
  kind?: MaterialKind;
  manufacturer?: string;
  catalogNo?: string;
}): Promise<Added> => {
  const name = normaliseName(input.name ?? '');
  if (name === '') return fail('Give the material a name.');
  const kinds: MaterialKind[] = ['REAGENT', 'CALIBRATOR', 'CONTROL', 'OTHER'];
  const kind = input.kind !== undefined && kinds.includes(input.kind) ? input.kind : 'OTHER';
  const state = await loadState();
  if (state.catalog.reagents.some((m) => m.name.toLowerCase() === name.toLowerCase())) {
    return fail(`${name} is already in the lot register.`);
  }
  const id = uniqueId(
    makeId('mat', name),
    new Set(state.catalog.reagents.map((m) => m.id)),
  );
  const material: Reagent = {
    id,
    name,
    kind,
    vendor: normaliseName(input.manufacturer ?? ''),
    catalogNo: normaliseName(input.catalogNo ?? ''),
  };
  await saveReagents([material], false);
  return { ok: true, id, detail: `Added ${name} to the lot register.` };
};

export const addLot = async (input: {
  materialId?: string;
  lotNo?: string;
  received?: string;
  expiry?: string;
}): Promise<Added> => {
  const lotNo = normaliseLotNo(input.lotNo ?? '');
  if (lotNo === '') return fail('Give the lot number.');
  const state = await loadState();
  const material = state.catalog.reagents.find((m) => m.id === input.materialId);
  if (material === undefined) return fail('Choose which material this lot is of.');
  if (
    state.catalog.lots.some(
      (lot) => lot.reagentId === material.id && lot.lotNo === lotNo,
    )
  ) {
    return fail(`${material.name} lot ${lotNo} is already in the register.`);
  }
  const received = optionalDate(input.received, 'received date');
  if (isAdded(received)) return received;
  const expiry = optionalDate(input.expiry, 'expiry date');
  if (isAdded(expiry)) return expiry;

  const id = uniqueId(
    makeId('lot', material.name, lotNo),
    new Set(state.catalog.lots.map((lot) => lot.id)),
  );
  const lot: Lot = {
    id,
    reagentId: material.id,
    lotNo,
    status: 'IN_USE',
    ...(received !== null ? { received } : {}),
    ...(expiry !== null ? { expiry } : {}),
  };
  await saveLots([lot], false, true);
  return { ok: true, id, detail: `Added ${material.name} lot ${lotNo}.` };
};

export const addAnalyzer = async (input: { name?: string }): Promise<Added> => {
  const name = normaliseName(input.name ?? '');
  if (name === '') return fail('Give the analyzer a name.');
  const state = await loadState();
  if (state.catalog.instruments.some((i) => i.name.toLowerCase() === name.toLowerCase())) {
    return fail(`${name} is already in the register.`);
  }
  const id = uniqueId(makeId('anl', name), new Set(state.catalog.instruments.map((i) => i.id)));
  const analyzer: Instrument = { id, name };
  await saveInstruments([analyzer], false);
  return { ok: true, id, detail: `Added ${name}.` };
};

export const addProcedure = async (input: {
  name?: string;
  version?: string;
  assay?: string;
}): Promise<Added> => {
  const name = normaliseName(input.name ?? '');
  const version = normaliseName(input.version ?? '');
  const assay = normaliseName(input.assay ?? '');
  if (name === '') return fail('Give the procedure a name.');
  if (version === '') return fail('Give the procedure version, for example v2.');
  if (assay === '') return fail('Say which test this procedure is for.');
  const state = await loadState();
  if (
    state.catalog.protocols.some(
      (p) => p.name.toLowerCase() === name.toLowerCase() && p.version.toLowerCase() === version.toLowerCase(),
    )
  ) {
    return fail(`${name} ${version} is already in the register.`);
  }
  const id = uniqueId(
    makeId('prc', name, version),
    new Set(state.catalog.protocols.map((p) => p.id)),
  );
  const procedure: Protocol = { id, name, version, assay };
  await saveProtocols([procedure], false);
  return { ok: true, id, detail: `Added ${name} ${version}.` };
};

/* ------------------------------------------------------- lot status by hand */

const PERSON_SETTABLE: LotStatus[] = ['QUARANTINED', 'CONFIRMED_BAD', 'CLEARED', 'IN_USE', 'RETIRED'];

export const setStatusByHand = async (input: {
  lotId?: string;
  status?: LotStatus;
  reason?: string;
}): Promise<Added> => {
  const state = await loadState();
  const lot = state.catalog.lots.find((candidate) => candidate.id === input.lotId);
  if (lot === undefined) return fail('That lot is not in the register.');
  if (input.status === undefined || !PERSON_SETTABLE.includes(input.status)) {
    return fail('Choose a status.');
  }
  const reason = normaliseName(input.reason ?? '');
  await setLotStatus(lot.id, input.status, reason === '' ? null : reason, today());
  return {
    ok: true,
    id: lot.id,
    detail: `Lot ${lot.lotNo} is now ${input.status.toLowerCase().replace(/_/g, ' ')}.`,
  };
};

/* ---------------------------------------------------------- crossover checks */

export interface CrossoverView {
  id: string;
  factorType: string;
  factorId: string;
  factorName: string;
  assay: string;
  plan: string;
  comparisonLotNo: string | null;
  suspectOutcome: Outcome | null;
  comparisonOutcome: Outcome | null;
  verdict: string | null;
  decidedOn: string | null;
  /** True when this is a confounded pair, so the result reads as a split check. */
  split: boolean;
  otherName: string | null;
}

const crossoverViews = async (state: LabState): Promise<CrossoverView[]> => {
  const controls = await loadControls();
  return controls.map((control) => {
    const ref = { type: control.factorType as 'lot' | 'instrument' | 'protocol', id: control.factorId };
    const stats = state.board.find(
      (candidate) => candidate.factor.type === ref.type && candidate.factor.id === ref.id,
    );
    const other = stats?.confoundedWith[0];
    return {
      id: control.id,
      factorType: control.factorType,
      factorId: control.factorId,
      factorName: factorTitle(ref, state.catalog),
      assay: control.assay,
      plan: control.plan,
      comparisonLotNo:
        state.catalog.lots.find((lot) => lot.id === control.comparisonLotId)?.lotNo ?? null,
      suspectOutcome: control.suspectOutcome,
      comparisonOutcome: control.comparisonOutcome,
      verdict: control.verdict,
      decidedOn: control.decidedOn,
      split: other !== undefined,
      otherName: other === undefined ? null : factorName(other, state.catalog),
    };
  });
};

export const listCrossovers = async (): Promise<CrossoverView[]> =>
  crossoverViews(await loadState());

/** Writes down the crossover check the engine suggested, so a person can record it later. */
export const planCrossoverCheck = async (input: {
  factorType?: string;
  factorId?: string;
}): Promise<Added> => {
  const state = await loadState();
  const stats = state.board.find(
    (candidate) =>
      candidate.factor.type === input.factorType && candidate.factor.id === input.factorId,
  );
  if (stats === undefined) return fail('That factor is not currently flagged.');
  const existing = await loadControls();
  if (
    existing.some(
      (control) =>
        control.factorType === stats.factor.type &&
        control.factorId === stats.factor.id &&
        control.verdict === null,
    )
  ) {
    return fail('A crossover check is already planned for this one. Record its result below.');
  }
  const analysis = state.analyses.find((a) => a.assay === stats.assay);
  const plan = analysis === undefined ? null : suggestControl(stats, analysis, state.catalog);
  if (plan === null) {
    return fail('There is no comparison lot with nothing against it, so a check cannot be designed yet.');
  }
  const comparison = stats.factor.type === 'lot'
    ? state.catalog.lots.find((lot) => {
        const target = state.catalog.lots.find((l) => l.id === stats.factor.id);
        return (
          target !== undefined &&
          lot.reagentId === target.reagentId &&
          lot.id !== stats.factor.id &&
          (lot.status === 'IN_USE' || lot.status === 'CLEARED')
        );
      })
    : undefined;
  const id = uniqueId(
    makeId('chk', stats.factor.type, stats.factor.id),
    new Set(existing.map((control) => control.id)),
  );
  await saveControl({
    id,
    factorType: stats.factor.type,
    factorId: stats.factor.id,
    assay: stats.assay,
    plan,
    comparisonLotId: comparison?.id ?? null,
  });
  return { ok: true, id, detail: 'Crossover check planned. Record its result when you have run it.' };
};

export interface CrossoverResult extends Added {
  verdict: string | null;
  statusNow: string | null;
}

/**
 * Records what the crossover check showed. The verdict rules are src/core's: suspect
 * failed and comparison passed confirms the lot, both passed clears it, anything else
 * is inconclusive and the check is repeated.
 */
export const recordCrossover = async (input: {
  id?: string;
  suspectOutcome?: Outcome;
  comparisonOutcome?: Outcome;
}): Promise<CrossoverResult> => {
  const bad = (detail: string): CrossoverResult => ({
    ok: false,
    id: null,
    detail,
    verdict: null,
    statusNow: null,
  });
  const outcomes: Outcome[] = ['WORKED', 'FAILED', 'PARTIAL', 'INCONCLUSIVE'];
  if (input.suspectOutcome === undefined || !outcomes.includes(input.suspectOutcome)) {
    return bad('Say what the suspect lot did.');
  }
  if (input.comparisonOutcome === undefined || !outcomes.includes(input.comparisonOutcome)) {
    return bad('Say what the comparison lot did.');
  }
  const controls = await loadControls();
  const control = controls.find((candidate) => candidate.id === input.id);
  if (control === undefined) return bad('That crossover check is not on file.');

  const state = await loadState();
  const stats = state.board.find(
    (candidate) =>
      candidate.factor.type === control.factorType && candidate.factor.id === control.factorId,
  );
  const confounded = stats?.confoundedWith[0];
  const decidedOn = today();

  if (confounded !== undefined) {
    // A confounded pair is settled by a split check, which can blame either, both or
    // neither, so it never silently confirms one of them.
    const split = applySplitControl(
      {
        first: factorName(stats!.factor, state.catalog),
        second: factorName(confounded, state.catalog),
      },
      {
        firstWithoutSecond: input.suspectOutcome,
        secondWithoutFirst: input.comparisonOutcome,
      },
    );
    await recordControlResult(
      control.id,
      input.suspectOutcome,
      input.comparisonOutcome,
      split.verdict,
      decidedOn,
    );
    if (split.verdict === 'FIRST' && control.factorType === 'lot') {
      await setLotStatus(control.factorId, 'CONFIRMED_BAD', split.reason, decidedOn);
    }
    return {
      ok: true,
      id: control.id,
      detail: split.reason,
      verdict: split.verdict,
      statusNow: null,
    };
  }

  const lot = state.catalog.lots.find((candidate) => candidate.id === control.factorId);
  const decision = applyControl(lot?.status ?? 'IN_USE', {
    suspectOutcome: input.suspectOutcome,
    comparisonOutcome: input.comparisonOutcome,
  });
  await recordControlResult(
    control.id,
    input.suspectOutcome,
    input.comparisonOutcome,
    decision.verdict,
    decidedOn,
  );
  // The same sentence the card will show, naming the comparison lot rather than
  // calling it "a lot that worked".
  const named = capitalise(
    decidedSentence({
      factorType: control.factorType,
      factorId: control.factorId,
      verdict: decision.verdict,
      decidedOn,
      comparisonLotNo:
        state.catalog.lots.find((candidate) => candidate.id === control.comparisonLotId)
          ?.lotNo ?? null,
      suspectOutcome: input.suspectOutcome,
      comparisonOutcome: input.comparisonOutcome,
    }),
  );
  const reason = decision.verdict === 'INCONCLUSIVE' ? decision.reason : `${named}.`;
  if (lot !== undefined && decision.status !== lot.status) {
    await setLotStatus(lot.id, decision.status, reason, decidedOn);
  }
  return {
    ok: true,
    id: control.id,
    detail: reason,
    verdict: decision.verdict,
    statusNow: decision.status,
  };
};

/* --------------------------------------------------------- QC runs of a lot */

export interface LotUsageView {
  lotId: string;
  lotNo: string;
  material: string;
  firstUsed: string | null;
  lastUsed: string | null;
  total: number;
  failed: number;
  passed: number;
  warning: number;
  invalid: number;
  runs: { key: string; date: string; assay: string; outcome: Outcome; demo: boolean; simulated: boolean }[];
}

/** Every QC run that used a lot, with the dates it was in use. */
export const lotUsageDetail = async (lotId: string): Promise<LotUsageView | null> => {
  const state = await loadState();
  const lot = state.catalog.lots.find((candidate) => candidate.id === lotId);
  if (lot === undefined) return null;
  const material = state.catalog.reagents.find((m) => m.id === lot.reagentId);
  const runs = affectedRuns(lot.id, state.runs);
  return {
    lotId: lot.id,
    lotNo: lot.lotNo,
    material: material?.name ?? 'Unknown material',
    firstUsed: runs[0]?.date ?? null,
    lastUsed: runs[runs.length - 1]?.date ?? null,
    total: runs.length,
    failed: runs.filter((run) => run.outcome === 'FAILED').length,
    // Counted separately so the total reconciles with the card: the card's "9 of 11"
    // leaves out the invalid runs, and this table does not.
    passed: runs.filter((run) => run.outcome === 'WORKED').length,
    warning: runs.filter((run) => run.outcome === 'PARTIAL').length,
    invalid: runs.filter((run) => run.outcome === 'INCONCLUSIVE').length,
    runs: runs.map((run) => ({
      key: run.key,
      date: run.date,
      assay: run.assay,
      outcome: run.outcome,
      demo: run.demo === true,
      simulated: run.simulated === true,
    })),
  };
};

/* ------------------------------------------------------------------ drafts */

export interface DraftsView {
  lotNo: string;
  material: string;
  supplierComplaint: string | null;
  traceabilityRecord: string;
  runKeys: string[];
  simulatedExcluded: number;
}

/**
 * The two drafts for a lot, as plain text. Shown in the case file so they work on a
 * site with no Rovo; the agent returns the same facts and may reword them.
 */
export const draftsForLot = async (lotId: string): Promise<DraftsView | null> => {
  const state = await loadState();
  const lot = state.catalog.lots.find((candidate) => candidate.id === lotId);
  if (lot === undefined) return null;
  const material = state.catalog.reagents.find((m) => m.id === lot.reagentId);

  const stats = state.board.find(
    (candidate) => candidate.factor.type === 'lot' && candidate.factor.id === lot.id,
  );
  const comparison =
    stats === undefined
      ? undefined
      : suggestAlternatives(lot.id, state.catalog, state.usage, state.asOf)[0]?.lotId;
  const controls = (await loadControls()).filter(
    (control) => control.factorType === 'lot' && control.factorId === lot.id,
  );
  const decided = controls.find(
    (control) => control.suspectOutcome !== null && control.comparisonOutcome !== null,
  );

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
                    state.catalog.lots.find((c) => c.id === decided.comparisonLotId)?.lotNo ??
                    decided.comparisonLotId,
                }
              : {}),
          },
        }
      : {}),
  });

  const runKeys = affectedRuns(lot.id, state.runs).map((run) => run.key);
  return {
    lotNo: lot.lotNo,
    material: material?.name ?? 'Unknown material',
    supplierComplaint: facts === null ? null : supplierComplaintDraft(facts),
    traceabilityRecord: traceabilityDraft({
      paragraph: methodsParagraph(runKeys, state.runs, state.catalog),
      runKeys,
      asOf: state.asOf,
    }),
    runKeys,
    simulatedExcluded: state.runs.filter(
      (run) => run.simulated === true && run.lotIds.includes(lot.id),
    ).length,
  };
};

/** After anything that changes a lot, settle the board again. */
export const settle = async (): Promise<void> => {
  await recompute();
};
