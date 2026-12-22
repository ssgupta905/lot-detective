/**
 * The global page's backend: Suspects, the lot register and Get started.
 *
 * Get started must render even when storage is broken, so every call that touches
 * Forge SQL reports its failure as data rather than throwing: an error state that hides
 * the button which fixes the error is useless.
 */
import Resolver from '@forge/resolver';
import { ODDS_CAVEAT } from '../core/explain';
import { warningsForLots } from '../core/warnings';
import { DEMO_SPACE_KEY } from '../core/demo/demoLab';
import { ensureSchema } from '../db/migrations';
import { loadControls, totals } from '../db/repository';
import { listSpaces } from '../jira/client';
import { IMPORT_HEADER, MAX_IMPORT_ROWS } from '../core/importcsv';
import { sampleImportCsv } from '../core/demo/sampleImport';
import { ImportBatchView, ImportPreviewView, RegisterView, SetupView, SuspectsView } from '../view';
import {
  importNext,
  importStatus,
  listImports,
  previewImport,
  removeImportNext,
  startImport,
} from '../service/imports';
import { InvestigationRef2, registerView, suspectsView } from '../service/present';
import {
  addCrossoverToInvestigation,
  investigationPreview,
  liveInvestigations,
  openInvestigation,
} from '../service/investigations';
import { LabState, loadState, recompute, today } from '../service/state';
import { resetNext, seedNext, seedStatus, simulate, startSeed } from '../service/seeder';
import {
  addAnalyzer,
  addLot,
  addMaterial,
  addProcedure,
  draftsForLot,
  listCrossovers,
  lotUsageDetail,
  planCrossoverCheck,
  recordCrossover,
  setStatusByHand,
  settle,
} from '../service/actions';

const EMPTY_SUSPECTS: SuspectsView = {
  asOf: '',
  suspects: [],
  totalRuns: 0,
  countedRuns: 0,
  invalidRuns: 0,
  testsExamined: [],
  windowDays: 90,
  oddsCaveat: ODDS_CAVEAT,
  registerEmpty: true,
  partialLoad: null,
};

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Open investigations, paired with their lots, for whichever surface asks. */
const investigationRefs = async (): Promise<InvestigationRef2[]> =>
  (await liveInvestigations()).map((investigation) => ({
    lotId: investigation.lotId,
    ref: {
      issueKey: investigation.issueKey,
      status: investigation.status,
      statusCategory: investigation.statusCategory,
      closed: investigation.closed,
    },
  }));

/** The crossover checks a person has already decided, for whichever surface asks. */
const decidedChecks = async (state: LabState) =>
  (await loadControls())
    .filter((control) => control.verdict !== null)
    .map((control) => ({
      factorType: control.factorType,
      factorId: control.factorId,
      verdict: control.verdict as string,
      decidedOn: control.decidedOn,
      comparisonLotNo:
        state.catalog.lots.find((lot) => lot.id === control.comparisonLotId)?.lotNo ?? null,
      suspectOutcome: control.suspectOutcome,
      comparisonOutcome: control.comparisonOutcome,
    }));

const resolver = new Resolver();

resolver.define('getSuspects', async (): Promise<SuspectsView & { problem: string | null }> => {
  try {
    // Recompute on open: a QC run logged elsewhere must show up here immediately.
    const state = await recompute();
    const decided = await decidedChecks(state);
    const seed = await seedStatus();
    const partial =
      seed.spaceKey !== null && !seed.done && seed.total > 0
        ? { created: seed.created, total: seed.total }
        : null;
    return {
      ...suspectsView(state, ODDS_CAVEAT, decided, partial, await investigationRefs()),
      problem: null,
    };
  } catch (error) {
    console.error('Lot Detective could not load Suspects', error);
    return { ...EMPTY_SUSPECTS, problem: message(error) };
  }
});

resolver.define('getRegister', async (): Promise<RegisterView & { problem: string | null }> => {
  try {
    const state = await loadState();
    const warnings = warningsForLots(
      state.catalog.lots.map((lot) => lot.id),
      state.catalog.lots,
      state.asOf,
    );
    return {
      ...registerView(
        state,
        warnings,
        await decidedChecks(state),
        await investigationRefs(),
      ),
      problem: null,
    };
  } catch (error) {
    console.error('Lot Detective could not load the lot register', error);
    return {
      materials: [],
      analyzers: [],
      procedures: [],
      warnings: [],
      asOf: '',
      problem: message(error),
    };
  }
});

/**
 * Get started. Each piece is fetched independently and failures are reported in place,
 * so a broken schema still leaves the "Apply the schema now" button on screen.
 */
resolver.define('getSetup', async (): Promise<SetupView> => {
  let schemaReady = false;
  let schemaMessage = '';
  let counts = { materials: 0, lots: 0, runs: 0, demoRuns: 0, simulatedRuns: 0 };
  try {
    const report = await ensureSchema();
    schemaReady = true;
    schemaMessage =
      report.applied.length > 0
        ? `Applied ${report.applied.length} schema step${report.applied.length === 1 ? '' : 's'}.`
        : 'The schema is in place.';
    const t = await totals();
    counts = {
      materials: t.reagents,
      lots: t.lots,
      runs: t.runs,
      demoRuns: t.demoRuns,
      simulatedRuns: t.simulatedRuns,
    };
  } catch (error) {
    console.error('Lot Detective could not reach its storage', error);
    schemaMessage = `Storage is not ready yet: ${message(error)}`;
  }

  let seed = {
    running: false,
    done: false,
    created: 0,
    total: 0,
    spaceKey: null as string | null,
    message: 'No demo lab loaded.',
  };
  if (schemaReady) {
    try {
      seed = await seedStatus();
    } catch (error) {
      seed = { ...seed, message: `Could not read the demo lab's state: ${message(error)}` };
    }
  }

  let spaces: { key: string; name: string }[] = [];
  try {
    spaces = (await listSpaces()).map((space) => ({ key: space.key, name: space.name }));
  } catch (error) {
    console.error('Lot Detective could not list the spaces', error);
  }

  let importing = {
    id: null as string | null,
    running: false,
    done: true,
    created: 0,
    total: 0,
    spaceKey: null as string | null,
    message: '',
  };
  let imports: ImportBatchView[] = [];
  if (schemaReady) {
    try {
      importing = await importStatus();
      imports = await listImports();
    } catch (error) {
      console.error('Lot Detective could not read the imports', error);
    }
  }

  return {
    schemaReady,
    schemaMessage,
    totals: counts,
    seed,
    spaces,
    preferredSpaceKey: DEMO_SPACE_KEY,
    preferredSpaceExists: spaces.some((space) => space.key === DEMO_SPACE_KEY),
    importing,
    imports,
    importHeader: IMPORT_HEADER,
    importMaxRows: MAX_IMPORT_ROWS,
  };
});

/* --------------------------------------------- bring your own QC runs */

resolver.define('sampleImport', async (): Promise<{ text: string }> => ({
  text: sampleImportCsv(today()),
}));

resolver.define('checkImport', async ({ payload }): Promise<ImportPreviewView> =>
  previewImport((payload as { text?: string })?.text ?? ''),
);

resolver.define('startImport', async ({ payload }) => {
  const input = (payload ?? {}) as { text?: string; spaceKey?: string; sample?: boolean };
  try {
    return { ok: true, progress: await startImport(input.text ?? '', input.spaceKey ?? '', input.sample === true) };
  } catch (error) {
    console.error('Lot Detective could not start the import', error);
    return { ok: false, progress: null, detail: message(error) };
  }
});

resolver.define('importNext', async () => {
  try {
    return { ok: true, progress: await importNext() };
  } catch (error) {
    console.error('Lot Detective could not import the next QC runs', error);
    return { ok: false, progress: null, detail: message(error) };
  }
});

resolver.define('removeImportNext', async ({ payload }) => {
  const id = (payload as { id?: string })?.id ?? '';
  try {
    return { ok: true, progress: await removeImportNext(id) };
  } catch (error) {
    console.error('Lot Detective could not remove the import', error);
    return { ok: false, progress: null, detail: message(error) };
  }
});

resolver.define('applySchema', async (): Promise<{ ok: boolean; detail: string }> => {
  try {
    const report = await ensureSchema();
    return {
      ok: true,
      detail:
        report.applied.length > 0
          ? `Applied ${report.applied.join(', ')}.`
          : `The schema was already in place (${report.total} steps).`,
    };
  } catch (error) {
    console.error('Lot Detective could not apply the schema', error);
    return { ok: false, detail: message(error) };
  }
});

resolver.define('startSeed', async ({ payload }) => {
  const spaceKey = (payload as { spaceKey?: string })?.spaceKey ?? '';
  try {
    return { ok: true, progress: await startSeed(spaceKey) };
  } catch (error) {
    console.error('Lot Detective could not start the demo lab', error);
    return { ok: false, progress: null, detail: message(error) };
  }
});

resolver.define('seedNext', async () => {
  try {
    return { ok: true, progress: await seedNext() };
  } catch (error) {
    console.error('Lot Detective could not load the next chunk of the demo lab', error);
    return { ok: false, progress: null, detail: message(error) };
  }
});

resolver.define('simulateRuns', async () => {
  try {
    const result = await simulate();
    return { ok: true, detail: result.message, created: result.created };
  } catch (error) {
    console.error('Lot Detective could not simulate more QC runs', error);
    return { ok: false, detail: message(error), created: [] };
  }
});

/* ------------------------------------------------------------ phase C actions */

const action = <T,>(name: string, work: (payload: Record<string, unknown>) => Promise<T>) =>
  resolver.define(name, async ({ payload }) => {
    try {
      return await work((payload ?? {}) as Record<string, unknown>);
    } catch (error) {
      console.error(`Lot Detective could not ${name}`, error);
      return { ok: false, id: null, detail: message(error) };
    }
  });

action('addMaterial', (payload) => addMaterial(payload));
action('addLot', (payload) => addLot(payload));
action('addAnalyzer', (payload) => addAnalyzer(payload));
action('addProcedure', (payload) => addProcedure(payload));
action('setLotStatus', async (payload) => {
  const result = await setStatusByHand(payload);
  if (result.ok) await settle();
  return result;
});
action('planCrossover', (payload) => planCrossoverCheck(payload));
action('recordCrossover', async (payload) => {
  const result = await recordCrossover(payload);
  if (result.ok) await settle();
  return result;
});
/**
 * A work item key that currently uses a lot, so Get started can link to a real QC run.
 * Keys change every time the demo lab is loaded and differ on every site, so no key is
 * ever written into a document.
 */
action('findRunUsingLot', async (payload) => {
  const lotNo = String(payload.lotNo ?? '').trim().toUpperCase();
  const state = await loadState();
  const lot = state.catalog.lots.find(
    (candidate) => candidate.lotNo.toUpperCase() === lotNo,
  );
  if (lot === undefined) return { ok: false, detail: `No lot ${lotNo} in the register.` };
  const failed = state.runs.filter(
    (run) => run.lotIds.includes(lot.id) && run.outcome === 'FAILED',
  );
  const any = failed.length > 0 ? failed : state.runs.filter((run) => run.lotIds.includes(lot.id));
  const run = any[any.length - 1];
  return run === undefined
    ? { ok: false, detail: `No QC run has used lot ${lotNo} yet.` }
    : { ok: true, key: run.key, assay: run.assay };
});

action('investigationPreview', async (payload) => {
  const state = await loadState();
  const preview = investigationPreview(state, String(payload.lotId ?? ''));
  return preview === null
    ? { ok: false, detail: 'That lot is not currently flagged.' }
    : {
        ok: true,
        preview: {
          summary: `Investigate lot ${preview.lotNo} (${preview.material}): ${preview.failsWith} of ${preview.runsWith} QC runs failed`,
          spaceKey: preview.spaceKey,
          runs: preview.runs.length,
          failedRuns: preview.failedRunKeys.length,
          cannotSeparate: preview.cannotSeparate.map((other) => other.name),
          hasCrossover: preview.crossover !== null,
        },
      };
});

action('openInvestigation', (payload) =>
  openInvestigation({
    lotId: String(payload.lotId ?? ''),
    spaceKey: typeof payload.spaceKey === 'string' ? payload.spaceKey : null,
  }),
);

action('addCrossoverToInvestigation', (payload) =>
  addCrossoverToInvestigation(String(payload.lotId ?? '')),
);

action('lotDrafts', async (payload) => {
  const drafts = await draftsForLot(String(payload.lotId ?? ''));
  return drafts === null
    ? { ok: false, detail: 'That lot is not in the register.' }
    : { ok: true, drafts };
});
action('lotUsage', async (payload) => {
  const usage = await lotUsageDetail(String(payload.lotId ?? ''));
  return usage === null ? { ok: false, detail: 'That lot is not in the register.' } : { ok: true, usage };
});
resolver.define('listCrossovers', async () => {
  try {
    return { ok: true, crossovers: await listCrossovers() };
  } catch (error) {
    console.error('Lot Detective could not list the crossover checks', error);
    return { ok: false, crossovers: [], detail: message(error) };
  }
});

resolver.define('resetNext', async () => {
  try {
    return { ok: true, progress: await resetNext() };
  } catch (error) {
    console.error('Lot Detective could not remove the next chunk of the demo lab', error);
    return { ok: false, progress: null, detail: message(error) };
  }
});

export const boardResolver = resolver.getDefinitions();
