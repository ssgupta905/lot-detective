/**
 * The run panel's backend: read the QC run on this work item, warn about the lots it
 * uses, and save a change. Thin, as the rules require: every judgement is src/core's.
 */
import Resolver from '@forge/resolver';
import { buildLabRunProperty, emptyRun, parseLabRunProperty, validateRun } from '../core/labrun';
import { LOT_STATUS_LOZENGE } from '../core/explain';
import { Run } from '../core/types';
import { suggestAlternatives, warningsForRun, worstLevel } from '../core/warnings';
import { deleteRun as deleteRunRow, saveRun as saveRunRow } from '../db/repository';
import { deleteLabRun, readLabRun, writeLabRun } from '../jira/client';
import { Alternative, PanelView, RunDraft, SaveRunResult } from '../view';
import {
  analyzerOptions,
  lotView,
  procedureOptions,
  testNames,
} from '../service/present';
import { LabState, loadState, refreshLotStatuses, today } from '../service/state';

/** The work item the panel is rendered on. */
const issueKeyFrom = (context: unknown): string => {
  const extension = (context as { extension?: { issue?: { key?: string } } })?.extension;
  const key = extension?.issue?.key;
  if (typeof key !== 'string' || key === '') {
    throw new Error('This panel only runs on a work item.');
  }
  return key;
};

const draftOf = (run: Run, notes: string): RunDraft => ({
  assay: run.assay,
  date: run.date,
  lotIds: [...run.lotIds],
  instrumentId: run.instrumentId ?? null,
  protocolId: run.protocolId ?? null,
  outcome: run.outcome,
  notes,
});

const runOf = (issueKey: string, draft: RunDraft): Run => {
  const run: Run = {
    key: issueKey,
    assay: draft.assay,
    date: draft.date,
    lotIds: draft.lotIds,
    outcome: draft.outcome,
  };
  if (draft.instrumentId !== null) run.instrumentId = draft.instrumentId;
  if (draft.protocolId !== null) run.protocolId = draft.protocolId;
  return run;
};

const buildView = (
  issueKey: string,
  state: LabState,
  logged: boolean,
  draft: RunDraft,
  flags: { demo: boolean; simulated: boolean },
  updatedAt: string,
): PanelView => {
  const warnings = warningsForRun(
    {
      assay: draft.assay,
      lotIds: draft.lotIds,
      ...(draft.instrumentId !== null ? { instrumentId: draft.instrumentId } : {}),
      ...(draft.protocolId !== null ? { protocolId: draft.protocolId } : {}),
    },
    state.catalog,
    state.analyses,
    state.asOf,
  );
  // Only offer a swap for the lots that actually carry a warning.
  const alternatives: Record<string, Alternative[]> = {};
  for (const warning of warnings) {
    if (warning.factor.type !== 'lot') continue;
    const options = suggestAlternatives(
      warning.factor.id,
      state.catalog,
      state.usage,
      state.asOf,
    );
    if (options.length > 0) alternatives[warning.factor.id] = options;
  }
  return {
    issueKey,
    logged,
    draft,
    demo: flags.demo,
    simulated: flags.simulated,
    warnings,
    alternatives,
    lots: state.catalog.lots.map((lot) => lotView(lot, state)),
    tests: testNames(state),
    analyzers: analyzerOptions(state.catalog),
    procedures: procedureOptions(state.catalog),
    registerEmpty: state.catalog.lots.length === 0,
    asOf: state.asOf,
    updatedAt,
  };
};

const loadPanel = async (issueKey: string): Promise<PanelView> => {
  const [raw, state] = await Promise.all([readLabRun(issueKey), loadState()]);
  const parsed = parseLabRunProperty(issueKey, raw);
  if (parsed === null) {
    return buildView(
      issueKey,
      state,
      false,
      draftOf(emptyRun(issueKey, today()), ''),
      { demo: false, simulated: false },
      '',
    );
  }
  return buildView(
    issueKey,
    state,
    true,
    draftOf(parsed.run, parsed.notes),
    { demo: parsed.run.demo === true, simulated: parsed.run.simulated === true },
    parsed.updatedAt,
  );
};

const resolver = new Resolver();

resolver.define('getPanel', async ({ context }): Promise<PanelView> => {
  return loadPanel(issueKeyFrom(context));
});

resolver.define('saveRun', async ({ context, payload }): Promise<SaveRunResult> => {
  const issueKey = issueKeyFrom(context);
  const draft = (payload as { draft?: RunDraft })?.draft;
  if (draft === undefined) return { problems: ['Nothing to save.'], view: null };

  const run = runOf(issueKey, draft);
  const problems = validateRun(run);
  if (problems.length > 0) return { problems, view: null };

  // Keep whatever the work item already said about demo and simulated: saving an edit
  // must not quietly turn a simulated run into a real one, or the reverse.
  const existing = parseLabRunProperty(issueKey, await readLabRun(issueKey));
  if (existing?.run.demo === true) run.demo = true;
  if (existing?.run.simulated === true) run.simulated = true;

  const before = await loadState();
  const warnings = warningsForRun(
    {
      assay: run.assay,
      lotIds: run.lotIds,
      ...(run.instrumentId !== undefined ? { instrumentId: run.instrumentId } : {}),
      ...(run.protocolId !== undefined ? { protocolId: run.protocolId } : {}),
    },
    before.catalog,
    before.analyses,
    before.asOf,
  );
  const updatedAt = new Date().toISOString();

  await saveRunRow({ ...run, notes: draft.notes, title: '' });
  await writeLabRun(
    issueKey,
    buildLabRunProperty(run, before.catalog, {
      flaggedLotIds: warnings
        .filter((warning) => warning.factor.type === 'lot')
        .map((warning) => warning.factor.id),
      updatedAt,
      notes: draft.notes,
    }),
  );

  // The new run can change which lots are suspects, so recompute and write statuses.
  const after = await loadState();
  await refreshLotStatuses(after);
  const settled = await loadState();

  return {
    problems: [],
    view: buildView(
      issueKey,
      settled,
      true,
      draftOf(run, draft.notes),
      { demo: run.demo === true, simulated: run.simulated === true },
      updatedAt,
    ),
  };
});

/**
 * Forgets the QC run on this work item: the `labrun` property and Lot Detective's own
 * row. The work item is not touched and nothing else is deleted, so a run logged by
 * mistake can be taken back without an administrator.
 */
resolver.define('removeRun', async ({ context }): Promise<SaveRunResult> => {
  const issueKey = issueKeyFrom(context);
  await deleteRunRow(issueKey);
  await deleteLabRun(issueKey);
  const after = await loadState();
  await refreshLotStatuses(after);
  return { problems: [], view: await loadPanel(issueKey) };
});

export const runPanelResolver = resolver.getDefinitions();

/**
 * The lozenge Jira shows next to the panel's label while it is collapsed, so a warning
 * is visible without anyone opening anything.
 *
 * The handler receives the payload directly and returns an object keyed `status`. It
 * must never throw: a failure here would break the issue view, so anything unexpected
 * falls back to showing nothing.
 */
export const runPanelStatus = async (payload: unknown) => {
  try {
    const issueKey = issueKeyFrom(payload);
    const parsed = parseLabRunProperty(issueKey, await readLabRun(issueKey, 'app'));
    if (parsed === null) {
      return {
        status: { type: 'lozenge', value: { label: 'No QC run logged', type: 'default' } },
      };
    }
    const state = await loadState();
    const warnings = warningsForRun(
      {
        assay: parsed.run.assay,
        lotIds: parsed.run.lotIds,
        ...(parsed.run.instrumentId !== undefined
          ? { instrumentId: parsed.run.instrumentId }
          : {}),
        ...(parsed.run.protocolId !== undefined
          ? { protocolId: parsed.run.protocolId }
          : {}),
      },
      state.catalog,
      state.analyses,
      state.asOf,
    );
    // worstLevel takes LotWarning; a RunWarning carries the same level field.
    const worst = worstLevel(
      warnings.map((warning) => ({ ...warning, lotId: warning.factor.id })),
    );
    if (worst === undefined) {
      return {
        status: { type: 'lozenge', value: { label: 'Nothing flagged', type: 'success' } },
      };
    }
    const lotWarning = warnings.find((warning) => warning.factor.type === 'lot');
    const confirmed = warnings.some((warning) => warning.code === 'CONFIRMED_BAD');
    const quarantined = warnings.some((warning) => warning.code === 'QUARANTINED');
    const label = confirmed
      ? LOT_STATUS_LOZENGE.CONFIRMED_BAD.label
      : quarantined
        ? LOT_STATUS_LOZENGE.QUARANTINED.label
        : worst === 'danger' || worst === 'warning'
          ? lotWarning === undefined
            ? 'Suspect factor'
            : 'Suspect lot'
          : 'Worth a look';
    return {
      status: {
        type: 'lozenge',
        value: { label, type: worst === 'info' ? 'moved' : 'removed' },
      },
    };
  } catch (error) {
    console.error('Lot Detective could not work out the collapsed panel status', error);
    return {};
  }
};
