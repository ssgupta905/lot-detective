/**
 * Opening and tracking an investigation.
 *
 * Finding the lot is half the job; what follows is work, and Jira is where work is
 * tracked. This creates one work item per suspect lot, as the person who pressed the
 * button, and keeps a row so the app recognises it later without a label or a custom
 * field.
 *
 * Nothing here runs on its own. Every call is behind a button or an agent action the
 * person confirmed.
 */
import { factorName, VERDICT_LABELS } from '../core/explain';
import { explainFactor, suggestControl } from '../core/explain';
import {
  InvestigationInput,
  InvestigationRun,
  crossoverComment,
  investigationDescription,
  investigationSummary,
} from '../core/investigation';
import { affectedRuns } from '../core/facts';
import { failuresToSuspect } from '../core/whatif';
import {
  StoredInvestigation,
  claimInvestigation,
  forgetInvestigation,
  loadControls,
  loadInvestigations,
} from '../db/repository';
import {
  addComment,
  createIssueAsUser,
  deleteIssue,
  linkIssues,
  neutralPriorityId,
  readIssueStatus,
  relatesLinkTypeId,
  runIssueTypeId,
  writeInvestigationProperty,
} from '../jira/client';
import { decidedSentence } from './present';
import { LabState, loadState, today } from './state';

/** Jira caps how many links are worth making in one go; the table carries the rest. */
const MAX_LINKS = 25;

export interface InvestigationView {
  lotId: string;
  issueKey: string;
  status: string | null;
  statusCategory: string | null;
  /** True once the work item is done, so the button is offered again. */
  closed: boolean;
}

/**
 * The investigations that still exist, with their live status. A work item someone
 * deleted is forgotten here, so the button comes back rather than pointing at nothing.
 */
export const liveInvestigations = async (): Promise<InvestigationView[]> => {
  const rows = await loadInvestigations();
  const out: InvestigationView[] = [];
  for (const row of rows) {
    const status = await readIssueStatus(row.issueKey);
    if (status === null) {
      await forgetInvestigation(row.lotId);
      continue;
    }
    out.push({
      lotId: row.lotId,
      issueKey: row.issueKey,
      status: status.status,
      statusCategory: status.category,
      closed: status.category === 'done',
    });
  }
  return out;
};

/** The space most of a lot's QC runs are in, which is the sensible default. */
export const defaultSpaceFor = (state: LabState, lotId: string): string | null => {
  const counts = new Map<string, number>();
  for (const run of affectedRuns(lotId, state.runs)) {
    const space = run.key.split('-')[0];
    if (space === undefined || space === '') continue;
    counts.set(space, (counts.get(space) ?? 0) + 1);
  }
  let best: string | null = null;
  let most = 0;
  for (const [space, count] of counts) {
    if (count > most) {
      best = space;
      most = count;
    }
  }
  return best;
};

/** Everything the modal previews, and everything the work item will say. */
export const investigationPreview = (
  state: LabState,
  lotId: string,
): (InvestigationInput & { spaceKey: string | null; failedRunKeys: string[] }) | null => {
  const lot = state.catalog.lots.find((candidate) => candidate.id === lotId);
  if (lot === undefined) return null;
  const material = state.catalog.reagents.find((m) => m.id === lot.reagentId);
  const stats = state.board.find(
    (candidate) => candidate.factor.type === 'lot' && candidate.factor.id === lotId,
  );
  if (stats === undefined) return null;
  const analysis = state.analyses.find((a) => a.assay === stats.assay);
  if (analysis === undefined) return null;

  const toSuspect =
    stats.state === 'WATCH'
      ? failuresToSuspect(state.runs, stats.factor, stats.assay, { asOf: state.asOf })
      : undefined;
  const evidence = explainFactor(stats, analysis, state.catalog, {
    failuresToSuspect: toSuspect,
  }).lines;

  const runs: InvestigationRun[] = affectedRuns(lotId, state.runs).map((run) => ({
    key: run.key,
    date: run.date,
    analyzer:
      state.catalog.instruments.find((i) => i.id === run.instrumentId)?.name ?? null,
    outcome: run.outcome,
  }));

  return {
    lotNo: lot.lotNo,
    material: material?.name ?? 'Unknown material',
    assay: stats.assay,
    evidence,
    failsWith: stats.failsWith,
    runsWith: stats.runsWith,
    cannotSeparate: stats.confoundedWith.map((ref) => {
      const other = analysis.factors.find(
        (candidate) =>
          candidate.factor.type === ref.type && candidate.factor.id === ref.id,
      );
      return {
        name: factorName(ref, state.catalog),
        line:
          other === undefined
            ? 'was used alongside this lot in most of these QC runs.'
            : (explainFactor(other, analysis, state.catalog).lines[0] ?? ''),
      };
    }),
    crossover: suggestControl(stats, analysis, state.catalog),
    runs,
    spaceKey: defaultSpaceFor(state, lotId),
    failedRunKeys: runs.filter((run) => run.outcome === 'FAILED').map((run) => run.key),
  };
};

export interface OpenResult {
  ok: boolean;
  created: boolean;
  issueKey: string | null;
  detail: string;
}

/**
 * Opens the investigation, or returns the one that is already open.
 *
 * The slot is claimed in Forge SQL *before* the work item is created, so a second press
 * cannot race in behind the first. If creating the work item then fails, the claim is
 * released.
 */
export const openInvestigation = async (input: {
  lotId: string;
  spaceKey?: string | null;
}): Promise<OpenResult> => {
  const state = await loadState();
  const existing = (await liveInvestigations()).find(
    (investigation) => investigation.lotId === input.lotId,
  );
  if (existing !== undefined && !existing.closed) {
    return {
      ok: true,
      created: false,
      issueKey: existing.issueKey,
      detail: `An investigation is already open: ${existing.issueKey}.`,
    };
  }
  if (existing !== undefined && existing.closed) {
    await forgetInvestigation(existing.lotId);
  }

  const preview = investigationPreview(state, input.lotId);
  if (preview === null) {
    return {
      ok: false,
      created: false,
      issueKey: null,
      detail: 'That lot is not currently flagged, so there is nothing to investigate.',
    };
  }
  const spaceKey = (input.spaceKey ?? preview.spaceKey ?? '').trim().toUpperCase();
  if (spaceKey === '') {
    return {
      ok: false,
      created: false,
      issueKey: null,
      detail: 'Choose a space for the investigation.',
    };
  }

  const issueTypeId = await runIssueTypeId(spaceKey);
  const priorityId = await neutralPriorityId(spaceKey, issueTypeId);
  const created = await createIssueAsUser({
    projectKey: spaceKey,
    issueTypeId,
    summary: investigationSummary(preview),
    description: investigationDescription(preview, (key) => `/browse/${key}`),
    priorityId,
  });

  const demo = state.demoLotIds.has(input.lotId);
  const claimed = await claimInvestigation(input.lotId, created.key, created.id, demo);
  if (!claimed) {
    // Someone else won the race between the preview and the claim. Remove what we
    // just made rather than leave two work items for one lot.
    await deleteIssue(created.key);
    const winner = (await loadInvestigations()).find(
      (row) => row.lotId === input.lotId,
    );
    return {
      ok: true,
      created: false,
      issueKey: winner?.issueKey ?? null,
      detail: `An investigation was already open: ${winner?.issueKey ?? 'another work item'}.`,
    };
  }

  await writeInvestigationProperty(created.key, {
    lotId: input.lotId,
    lotNo: preview.lotNo,
    openedAt: today(),
  });

  // Links are a convenience; the table in the description is the record. A site with
  // no Relates type, or a person who may not link, still gets a complete work item.
  const linkTypeId = await relatesLinkTypeId();
  let linked = 0;
  if (linkTypeId !== null) {
    for (const key of preview.failedRunKeys.slice(0, MAX_LINKS)) {
      if (await linkIssues(linkTypeId, created.key, key)) linked += 1;
    }
  }

  return {
    ok: true,
    created: true,
    issueKey: created.key,
    detail: `Opened ${created.key}${linked > 0 ? `, linked to ${linked} failed QC run${linked === 1 ? '' : 's'}` : ''}.`,
  };
};

/** Adds one comment with a recorded crossover result. Never automatic. */
export const addCrossoverToInvestigation = async (
  lotId: string,
): Promise<{ ok: boolean; detail: string }> => {
  const state = await loadState();
  const investigation = (await liveInvestigations()).find(
    (candidate) => candidate.lotId === lotId,
  );
  if (investigation === undefined) {
    return { ok: false, detail: 'There is no investigation open for this lot.' };
  }
  const lot = state.catalog.lots.find((candidate) => candidate.id === lotId);
  const control = (await loadControls()).find(
    (candidate) =>
      candidate.factorType === 'lot' &&
      candidate.factorId === lotId &&
      candidate.verdict !== null,
  );
  if (lot === undefined || control === undefined) {
    return { ok: false, detail: 'No crossover check has been recorded for this lot yet.' };
  }
  const check = {
    factorType: 'lot',
    factorId: lotId,
    verdict: control.verdict as string,
    decidedOn: control.decidedOn,
    comparisonLotNo:
      state.catalog.lots.find((candidate) => candidate.id === control.comparisonLotId)
        ?.lotNo ?? null,
    suspectOutcome: control.suspectOutcome,
    comparisonOutcome: control.comparisonOutcome,
  };
  await addComment(
    investigation.issueKey,
    crossoverComment({
      lotNo: lot.lotNo,
      verdictLabel: VERDICT_LABELS[check.verdict] ?? check.verdict,
      sentence: decidedSentence(check),
      decidedOn: control.decidedOn ?? today(),
    }),
  );
  return { ok: true, detail: `Added the result to ${investigation.issueKey}.` };
};

/** Reset removes the work items opened on demo lots, and nothing else. */
export const removeDemoInvestigations = async (): Promise<number> => {
  const rows: StoredInvestigation[] = await loadInvestigations();
  let removed = 0;
  for (const row of rows.filter((candidate) => candidate.demo)) {
    try {
      await deleteIssue(row.issueKey);
      removed += 1;
    } catch (error) {
      console.warn(`Could not delete investigation ${row.issueKey}`, error);
    }
    await forgetInvestigation(row.lotId);
  }
  return removed;
};
