/**
 * The `labrun` issue property: a QC run mirrored onto its work item in the shape the
 * `jira:entityProperty` module indexes.
 *
 * Why a property and not a custom field: the app works on anyone's work items without
 * a Jira admin creating a field or putting it on a screen, and Jira still indexes it,
 * so `labRunLots ~ "24-117"` can find every QC run that used a lot.
 *
 * No patient data is stored here, or anywhere else in the app. A QC run is a control
 * measurement; the note field says so.
 *
 * Pure: no Forge imports.
 */
import { Catalog, Lot, Outcome, Run } from './types';

export const LABRUN_PROPERTY_KEY = 'labrun';

export const OUTCOMES: readonly Outcome[] = [
  'WORKED',
  'FAILED',
  'PARTIAL',
  'INCONCLUSIVE',
];

/** Sentence case, as the UI rules require. */
export const OUTCOME_LABELS: Record<Outcome, string> = {
  WORKED: 'Passed',
  FAILED: 'Failed',
  PARTIAL: 'Warning',
  INCONCLUSIVE: 'Invalid',
};

/**
 * Helper text in the outcome picker, so the four words mean the same to everyone.
 * Lower-case sentence fragments, meant to follow the label after a dash. Never
 * re-case them in the UI: "QC" is an acronym and lower-casing it reads as a typo.
 */
export const OUTCOME_HELP: Record<Outcome, string> = {
  WORKED: 'in control',
  FAILED: 'out of control',
  PARTIAL: 'accepted with a warning',
  INCONCLUSIVE: 'not a QC result, for example a short sample',
};

/** Shown under the note field. The app never asks for, and never stores, patient data. */
export const NOTE_HELP = 'Don’t enter patient information.';

export const OUTCOME_APPEARANCE: Record<
  Outcome,
  'success' | 'removed' | 'moved' | 'default'
> = {
  WORKED: 'success',
  FAILED: 'removed',
  PARTIAL: 'moved',
  INCONCLUSIVE: 'default',
};

export interface LabRunProperty {
  /** Indexed as `text`: lot numbers as written, each with a tokeniser-proof alias. */
  lots: string;
  /** Indexed as `text`: material names. */
  reagents: string;
  assay: string;
  outcome: Outcome;
  /** Analyzer name, indexed as `string` for exact matching. */
  instrument: string;
  /** Procedure as "name version", for example "Troponin QC v4". */
  protocol: string;
  /** YYYY-MM-DD, indexed as `date`. */
  runDate: string;
  /** Lot numbers on this run that carried a warning when it was saved. */
  flagged: string;
  /** Not indexed: what the panel needs to rebuild the run exactly. */
  lotIds: string[];
  instrumentId?: string;
  protocolId?: string;
  measuredValue?: number;
  notes?: string;
  /** Created by Load demo lab. */
  demo?: boolean;
  /** Added by Simulate runs. */
  simulated?: boolean;
  updatedAt: string;
  schema: 1;
}

export const normaliseLotNo = (raw: string): string => raw.trim().toUpperCase();

export const normaliseName = (raw: string): string => raw.trim().replace(/\s+/g, ' ');

/**
 * Jira tokenises a `text` field before indexing, and "24-117" may not survive as one
 * token. So each lot number is indexed twice: as written, and as a single
 * alphanumeric alias ("LOT24117"). Whatever the tokeniser does, one form matches.
 */
export const lotSearchTokens = (lotNo: string): string[] => {
  const normalised = normaliseLotNo(lotNo);
  if (normalised === '') return [];
  const alias = `LOT${normalised.replace(/[^A-Z0-9]/g, '')}`;
  return alias === 'LOT' ? [normalised] : [normalised, alias];
};

export const lotSearchField = (lotNos: readonly string[]): string => {
  const seen = new Set<string>();
  for (const lotNo of lotNos) for (const token of lotSearchTokens(lotNo)) seen.add(token);
  return [...seen].join(' ');
};

export const isOutcome = (value: unknown): value is Outcome =>
  typeof value === 'string' && (OUTCOMES as readonly string[]).includes(value);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "Troponin QC v4": the procedure and its version. */
export const protocolLabel = (catalog: Catalog, protocolId?: string): string => {
  const protocol = catalog.protocols.find((candidate) => candidate.id === protocolId);
  return protocol === undefined ? '' : `${protocol.name} ${protocol.version}`;
};

export const instrumentLabel = (catalog: Catalog, instrumentId?: string): string =>
  catalog.instruments.find((candidate) => candidate.id === instrumentId)?.name ?? '';

/** "hs-Troponin I reagent lot 24-117". */
export const lotLabel = (catalog: Catalog, lotId: string): string => {
  const lot = catalog.lots.find((candidate) => candidate.id === lotId);
  if (lot === undefined) return lotId;
  const reagent = catalog.reagents.find((candidate) => candidate.id === lot.reagentId);
  return `${reagent?.name ?? 'Unknown material'} lot ${lot.lotNo}`;
};

/** Problems a person can fix, in plain words. Empty means the QC run can be logged. */
export const validateRun = (run: Run): string[] => {
  const problems: string[] = [];
  if (normaliseName(run.assay) === '') problems.push('Choose which test this QC run was for.');
  if (!ISO_DATE.test(run.date)) problems.push('Give the run date as YYYY-MM-DD.');
  if (!isOutcome(run.outcome)) problems.push('Say whether this QC run passed or failed.');
  if (run.lotIds.length === 0) {
    problems.push('Add at least one lot that this QC run used.');
  }
  if (new Set(run.lotIds).size !== run.lotIds.length) {
    problems.push('The same lot is listed twice. Remove the duplicate.');
  }
  if (
    run.measuredValue !== undefined &&
    (typeof run.measuredValue !== 'number' || !Number.isFinite(run.measuredValue))
  ) {
    problems.push('A measured value has to be a number, or left empty.');
  }
  return problems;
};

export interface BuildOptions {
  /** Lot ids on this run that carried a warning when it was saved. */
  flaggedLotIds?: readonly string[];
  updatedAt: string;
  notes?: string;
}

/** Turn a run into the indexed issue property. */
export const buildLabRunProperty = (
  run: Run,
  catalog: Catalog,
  options: BuildOptions,
): LabRunProperty => {
  const lots = run.lotIds
    .map((lotId) => catalog.lots.find((candidate) => candidate.id === lotId))
    .filter((lot): lot is Lot => lot !== undefined);
  const reagentNames = lots
    .map(
      (lot) =>
        catalog.reagents.find((candidate) => candidate.id === lot.reagentId)?.name ?? '',
    )
    .filter((name) => name !== '');
  const flaggedNos = (options.flaggedLotIds ?? [])
    .filter((lotId) => run.lotIds.includes(lotId))
    .map((lotId) => lots.find((lot) => lot.id === lotId)?.lotNo)
    .filter((lotNo): lotNo is string => lotNo !== undefined);

  const property: LabRunProperty = {
    lots: lotSearchField(lots.map((lot) => lot.lotNo)),
    reagents: [...new Set(reagentNames)].join(' '),
    assay: normaliseName(run.assay),
    outcome: run.outcome,
    instrument: instrumentLabel(catalog, run.instrumentId),
    protocol: protocolLabel(catalog, run.protocolId),
    runDate: run.date,
    flagged: lotSearchField(flaggedNos),
    lotIds: [...run.lotIds],
    updatedAt: options.updatedAt,
    schema: 1,
  };
  if (run.instrumentId !== undefined) property.instrumentId = run.instrumentId;
  if (run.protocolId !== undefined) property.protocolId = run.protocolId;
  if (run.measuredValue !== undefined) property.measuredValue = run.measuredValue;
  if (options.notes !== undefined && options.notes !== '') property.notes = options.notes;
  if (run.demo === true) property.demo = true;
  if (run.simulated === true) property.simulated = true;
  return property;
};

/** Rebuild a run from a property. Returns null for anything unrecognised. */
export const parseLabRunProperty = (
  issueKey: string,
  raw: unknown,
): { run: Run; notes: string; updatedAt: string } | null => {
  if (raw === null || typeof raw !== 'object') return null;
  const candidate = raw as Partial<LabRunProperty>;
  if (!isOutcome(candidate.outcome)) return null;
  if (typeof candidate.assay !== 'string' || typeof candidate.runDate !== 'string') {
    return null;
  }
  const lotIds = Array.isArray(candidate.lotIds)
    ? candidate.lotIds.filter((id): id is string => typeof id === 'string')
    : [];
  const run: Run = {
    key: issueKey,
    assay: candidate.assay,
    date: candidate.runDate,
    lotIds,
    outcome: candidate.outcome,
  };
  if (typeof candidate.instrumentId === 'string') run.instrumentId = candidate.instrumentId;
  if (typeof candidate.protocolId === 'string') run.protocolId = candidate.protocolId;
  if (typeof candidate.measuredValue === 'number') run.measuredValue = candidate.measuredValue;
  if (candidate.demo === true) run.demo = true;
  if (candidate.simulated === true) run.simulated = true;
  return {
    run,
    notes: typeof candidate.notes === 'string' ? candidate.notes : '',
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : '',
  };
};

/** A blank QC run for a work item nobody has logged yet. */
export const emptyRun = (issueKey: string, today: string, assay = ''): Run => ({
  key: issueKey,
  assay,
  date: today,
  lotIds: [],
  outcome: 'WORKED',
});
