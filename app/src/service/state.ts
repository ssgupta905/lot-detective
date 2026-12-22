/**
 * One place that loads the laboratory's state and runs the analysis, so the run panel,
 * Suspects and the Rovo actions all see the same numbers.
 *
 * The analysis itself is in src/core and is pure. This file only fetches and writes
 * back the lot statuses the analysis implies.
 *
 * Deliberately uncached. A warm Forge function instance keeps module state between
 * invocations, so a module-level cache would let one instance show numbers from before
 * another instance logged a QC run. Reading the whole QC log is four indexed queries;
 * showing a stale suspect board is a correctness bug. Callers that need the state more
 * than once in a request pass it along instead of asking twice.
 */
import { analyzeAll, lotUsage, suspectBoard } from '../core/analyze';
import { isoDate } from '../core/dates';
import { deriveAllLotStatuses } from '../core/lifecycle';
import { ensureSchema } from '../db/migrations';
import { AssayAnalysis, Catalog, FactorRef, FactorStats, Lot } from '../core/types';
import {
  StoredControl,
  StoredRun,
  loadCatalog,
  loadControls,
  loadDemoLotIds,
  loadImportedLotIds,
  loadLotReasons,
  loadRuns,
  setLotStatus,
} from '../db/repository';

export const today = (): string => isoDate(new Date());

export interface LabState {
  asOf: string;
  catalog: Catalog;
  runs: StoredRun[];
  analyses: AssayAnalysis[];
  board: FactorStats[];
  usage: ReturnType<typeof lotUsage>;
  reasons: Map<string, string>;
  /**
   * Lots that Load demo lab wrote. Read from the lot's own row, not from whether a demo
   * run happens to use it: a fresh demo lot with no QC runs yet is still demo data.
   */
  demoLotIds: Set<string>;
  /** Lots an import introduced, so the register can say where they came from. */
  importedLotIds: Set<string>;
}

/**
 * Loads the lot register and every QC run, then analyses each test.
 *
 * Reading all runs at once is deliberate: the statistics compare runs with a factor
 * against runs without it, so a per-run query would be both slower and wrong-headed.
 * A 90-day window in a real laboratory is hundreds of rows.
 */
export const loadState = async (): Promise<LabState> => {
  const asOf = today();
  // Once, before the three parallel reads: every one of them needs the tables to
  // exist, and the first use of the app is often a read, not the Get started button.
  await ensureSchema();
  const [catalog, runs, reasons, demoLotIds, importedLotIds] = await Promise.all([
    loadCatalog(),
    loadRuns(),
    loadLotReasons(),
    loadDemoLotIds(),
    loadImportedLotIds(),
  ]);
  const analyses = analyzeAll(runs, { asOf });
  return {
    asOf,
    catalog,
    runs,
    analyses,
    board: suspectBoard(analyses),
    usage: lotUsage(analyses),
    reasons,
    demoLotIds,
    importedLotIds,
  };
};

/**
 * Kept so callers can say "something changed" without knowing how state is loaded.
 * There is no cache to clear; see the note at the top of this file.
 */
export const invalidate = (): void => {};

/**
 * Applies the lot statuses the latest analysis implies, and returns what changed.
 * Statuses a person set (quarantined, confirmed bad, retired) are never overridden;
 * that rule lives in src/core/lifecycle.
 */
export const refreshLotStatuses = async (
  state: LabState,
): Promise<{ lotId: string; status: string; reason: string }[]> => {
  const decisions = deriveAllLotStatuses(state.catalog.lots, state.analyses, state.runs);
  const changed = decisions.filter((decision) => decision.changed);
  for (const decision of changed) {
    await setLotStatus(decision.lotId, decision.status, decision.reason, state.asOf);
  }
  return changed.map((decision) => ({
    lotId: decision.lotId,
    status: decision.status,
    reason: decision.reason,
  }));
};

/** Recompute, write the implied statuses, and return the settled state. */
export const recompute = async (): Promise<LabState> => {
  const first = await loadState();
  const changed = await refreshLotStatuses(first);
  return changed.length === 0 ? first : await loadState();
};

/* --------------------------------------------------------------- lookups */

export const findLot = (catalog: Catalog, idOrLotNo: string): Lot | undefined => {
  const needle = idOrLotNo.trim().toUpperCase();
  return (
    catalog.lots.find((lot) => lot.id === idOrLotNo) ??
    catalog.lots.find((lot) => lot.lotNo.toUpperCase() === needle)
  );
};

const factorRefKey = (ref: FactorRef) => `${ref.type}:${ref.id}`;

/**
 * Resolves what someone typed to a factor the analysis knows about: an id, a factor
 * key ("lot:lt-24-117"), a lot number, an instrument name or a protocol version.
 * Returns every match so a caller can say when a name is ambiguous.
 */
export const findFactors = (
  state: LabState,
  query: string,
  assay?: string,
): FactorStats[] => {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [];
  const pool = state.board.concat(
    state.analyses.flatMap((analysis) => analysis.factors),
  );
  const seen = new Set<string>();
  const unique = pool.filter((stats) => {
    const key = `${stats.assay}|${factorRefKey(stats.factor)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const inAssay =
    assay === undefined || assay.trim() === ''
      ? unique
      : unique.filter(
          (stats) => stats.assay.toLowerCase() === assay.trim().toLowerCase(),
        );

  const nameOf = (stats: FactorStats): string[] => {
    const ref = stats.factor;
    if (ref.type === 'lot') {
      const lot = state.catalog.lots.find((candidate) => candidate.id === ref.id);
      const reagent = state.catalog.reagents.find(
        (candidate) => candidate.id === lot?.reagentId,
      );
      return [
        ref.id,
        factorRefKey(ref),
        lot?.lotNo ?? '',
        `lot ${lot?.lotNo ?? ''}`,
        `${reagent?.name ?? ''} ${lot?.lotNo ?? ''}`,
        `${reagent?.name ?? ''} lot ${lot?.lotNo ?? ''}`,
      ];
    }
    if (ref.type === 'instrument') {
      const instrument = state.catalog.instruments.find(
        (candidate) => candidate.id === ref.id,
      );
      return [ref.id, factorRefKey(ref), instrument?.name ?? ''];
    }
    const protocol = state.catalog.protocols.find((candidate) => candidate.id === ref.id);
    return [
      ref.id,
      factorRefKey(ref),
      protocol === undefined ? '' : `${protocol.name} ${protocol.version}`,
      protocol === undefined ? '' : `protocol ${protocol.name} ${protocol.version}`,
      protocol?.version ?? '',
    ];
  };

  const exact = inAssay.filter((stats) =>
    nameOf(stats).some((name) => name.trim().toLowerCase() === needle),
  );
  if (exact.length > 0) return exact;
  return inAssay.filter((stats) =>
    nameOf(stats).some(
      (name) => name.trim() !== '' && name.trim().toLowerCase().includes(needle),
    ),
  );
};

export const controlsFor = async (ref: FactorRef): Promise<StoredControl[]> => {
  const controls = await loadControls();
  return controls.filter(
    (control) => control.factorType === ref.type && control.factorId === ref.id,
  );
};
