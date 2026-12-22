/**
 * The contract between the resolvers and the two UI Kit frontends.
 *
 * Pure: it imports only from src/core, never from a resolver or a Forge package, so
 * the frontend bundle stays free of backend code and Jest never loads @forge/api.
 * Both sides import these types, so a change to a field is a type error on both.
 */
import type { Explanation } from './core/explain';
import type { LotWarning, RunWarning, Alternative } from './core/warnings';
import type { MaterialKind, AnalysisState, LotStatus, Outcome } from './core/types';
import type { RunFact, SupplierReportFacts } from './core/facts';

export type { Alternative, Explanation, LotWarning, RunWarning, SupplierReportFacts };

/** A lozenge the frontend renders without deciding anything itself. */
export interface LozengeView {
  label: string;
  appearance: 'default' | 'inprogress' | 'moved' | 'new' | 'removed' | 'success';
  bold?: boolean;
}

/** One lot, as the register and the pickers show it. */
export interface LotView {
  id: string;
  lotNo: string;
  materialId: string;
  material: string;
  kind: MaterialKind;
  manufacturer: string;
  catalogNo: string;
  received: string | null;
  expiry: string | null;
  status: LotStatus;
  statusLozenge: LozengeView;
  statusReason: string | null;
  /** Shown in the register so the work is visible from both places. */
  investigation: InvestigationRef | null;
  /** QC runs in the analysis window that used this lot. */
  runs: number;
  demo: boolean;
  /** Where the lot came from: Demo data, Imported, or Logged by a person. */
  source: 'Demo data' | 'Imported' | 'Logged';
}

export interface OptionView {
  id: string;
  label: string;
}

/** What a person is logging or editing on a work item. */
export interface RunDraft {
  assay: string;
  date: string;
  lotIds: string[];
  instrumentId: string | null;
  protocolId: string | null;
  outcome: Outcome;
  notes: string;
}

export interface PanelView {
  issueKey: string;
  /** False when no QC run has been logged on this work item yet. */
  logged: boolean;
  draft: RunDraft;
  demo: boolean;
  simulated: boolean;
  warnings: RunWarning[];
  /** Other lots of the same material with nothing against them, by lot id. */
  alternatives: Record<string, Alternative[]>;
  lots: LotView[];
  tests: string[];
  analyzers: OptionView[];
  procedures: (OptionView & { assay: string })[];
  /** The register is empty, so the panel offers Get started instead of a form. */
  registerEmpty: boolean;
  /** Today, from the backend, so the editor can judge expiry without its own clock. */
  asOf: string;
  updatedAt: string;
}

export interface SaveRunResult {
  problems: string[];
  view: PanelView | null;
}

/** One card on Suspects. */
export interface SuspectView {
  factorType: 'lot' | 'instrument' | 'protocol';
  factorId: string;
  factorKey: string;
  assay: string;
  title: string;
  /** The factor as it reads inside a sentence: "lot 24-117", "Chemistry analyzer B". */
  name: string;
  state: AnalysisState;
  stateLozenge: LozengeView;
  /** The plain-words evidence, computed by src/core. */
  lines: string[];
  runsWith: number;
  failsWith: number;
  partialsWith: number;
  rateWith: number;
  runsWithout: number;
  failsWithout: number;
  rateWithout: number;
  pValue: number;
  qValue: number;
  testedFactors: number;
  testable: boolean;
  /** Work item keys behind runsWith, oldest first: the evidence links. */
  runKeys: string[];
  /** Names of the factors this one cannot be told apart from yet. */
  confoundedWith: string[];
  strata: {
    byName: string;
    withBoth: { runs: number; fails: number };
    withoutOther: { runs: number; fails: number };
    otherWithout: { runs: number; fails: number };
  }[];
  adjustedFor: string[];
  /** The crossover check that would settle it, or null. Hidden once one is recorded. */
  crossover: string | null;
  /**
   * The verdict a person recorded, once there is one. While this is set the card leads
   * with it, shows only the verdict's lozenge, and stops suggesting a check: the
   * question has been answered.
   */
  decided: {
    verdict: string;
    label: string;
    sentence: string;
    on: string;
  } | null;
  failuresToSuspect: number | null | undefined;
  /** Set when the factor is a lot. */
  lot: LotView | null;
  /** Lots a swap could use instead. */
  alternatives: Alternative[];
  /** How many of the counted runs are demo or simulated. */
  demoRuns: number;
  simulatedRuns: number;
  /** The investigation open for this lot, if a person opened one. */
  investigation: InvestigationRef | null;
  /** True when a crossover result exists that has not been added to it yet. */
  crossoverToShare: boolean;
}

/** An investigation work item, with its live status from Jira. */
export interface InvestigationRef {
  issueKey: string;
  status: string | null;
  statusCategory: string | null;
  closed: boolean;
}

export interface SuspectsView {
  asOf: string;
  suspects: SuspectView[];
  /** Totals so an empty board can say what was examined rather than nothing. */
  totalRuns: number;
  /** Of those, the ones the statistics counted, and the invalid ones left out. */
  countedRuns: number;
  invalidRuns: number;
  /** `failureRate` is this test's overall rate, not a "normal" baseline: it includes
   *  the failures of whatever is wrong. The UI must not label it "normally fails". */
  testsExamined: { assay: string; runs: number; failureRate: number }[];
  windowDays: number;
  oddsCaveat: string;
  registerEmpty: boolean;
  /**
   * Set when Load demo lab was interrupted. The load is driven from the browser a
   * chunk at a time, so navigating away stops it, and the board would otherwise show
   * confident numbers computed from half a demo lab.
   */
  partialLoad: { created: number; total: number } | null;
}

export interface RegisterView {
  materials: {
    id: string;
    name: string;
    kind: MaterialKind;
    kindLabel: string;
    manufacturer: string;
    catalogNo: string;
    lots: LotView[];
  }[];
  analyzers: OptionView[];
  procedures: { id: string; label: string; assay: string }[];
  warnings: LotWarning[];
  asOf: string;
}

export interface SetupView {
  schemaReady: boolean;
  schemaMessage: string;
  totals: { materials: number; lots: number; runs: number; demoRuns: number; simulatedRuns: number };
  seed: {
    running: boolean;
    done: boolean;
    created: number;
    total: number;
    spaceKey: string | null;
    message: string;
  };
  spaces: { key: string; name: string }[];
  /** The space key the demo lab belongs in, per the plan. */
  preferredSpaceKey: string;
  preferredSpaceExists: boolean;
  /** Bring your own QC runs: the import still being created, if there is one. */
  importing: {
    id: string | null;
    running: boolean;
    done: boolean;
    created: number;
    total: number;
    spaceKey: string | null;
    message: string;
  };
  /** Every import, newest first. */
  imports: ImportBatchView[];
  /** The exact header a pasted table needs. */
  importHeader: string;
  importMaxRows: number;
}

export interface ImportBatchView {
  id: string;
  label: string;
  spaceKey: string;
  total: number;
  created: number;
  done: boolean;
  sample: boolean;
}

export interface ImportPreviewView {
  ok: boolean;
  rows: number;
  seen: number;
  problems: { rowNo: number; message: string }[];
  ignoredColumns: string[];
  sample: {
    rowNo: number;
    date: string;
    assay: string;
    outcome: Outcome;
    analyzer: string;
    lots: string;
  }[];
  tests: string[];
  newMaterials: number;
  newLots: number;
  message: string;
}

/** The facts behind a draft, plus the plain template the case file shows without Rovo. */
export interface DraftView {
  title: string;
  body: string;
  facts: SupplierReportFacts | null;
  runs: RunFact[];
}
