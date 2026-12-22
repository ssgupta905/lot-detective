/** Shared types for Lot Detective's core. Dates are ISO calendar dates (YYYY-MM-DD), compared as strings. */

export type Outcome = 'WORKED' | 'FAILED' | 'PARTIAL' | 'INCONCLUSIVE';

/**
 * What a material is. Control levels are separate products, so each level is its own
 * material. Kind drives the wording of a crossover check: comparing two control lots
 * is a different sentence from comparing two reagent lots.
 */
export type MaterialKind = 'REAGENT' | 'CALIBRATOR' | 'CONTROL' | 'OTHER';

/** People are never a factor: only materials, instruments and protocol versions can be suspects. */
export type FactorType = 'lot' | 'instrument' | 'protocol';

export interface FactorRef {
  type: FactorType;
  id: string;
}

/** One QC run, as logged on a Jira work item (issue property `labrun`). */
export interface Run {
  key: string;
  assay: string;
  date: string;
  lotIds: string[];
  instrumentId?: string;
  protocolId?: string;
  outcome: Outcome;
  measuredValue?: number;
  /**
   * Created by Load demo lab. Counted in every number and every draft, labelled
   * "Demo data", and removed by Reset.
   */
  demo?: boolean;
  /**
   * A synthetic run added by the Simulate runs button. Counted in the statistics so
   * the board moves, but left out of supplier complaints and traceability records,
   * because no such QC run actually happened.
   */
  simulated?: boolean;
}

export type AnalysisState = 'CLEAR' | 'WATCH' | 'SUSPECT';

export interface Counts {
  runs: number;
  fails: number;
}

/** A factor's runs split by whether a second (confounding) factor was also present. */
export interface Stratum {
  by: FactorRef;
  withBoth: Counts;
  withoutOther: Counts;
  otherWithout: Counts;
}

export interface FactorStats {
  factor: FactorRef;
  assay: string;
  /** Runs that used this factor in the window (FAILED, WORKED and PARTIAL; INCONCLUSIVE is excluded). */
  runsWith: number;
  failsWith: number;
  partialsWith: number;
  /** Failure rate with the factor; PARTIAL counts as half a failure. */
  rateWith: number;
  runsWithout: number;
  failsWithout: number;
  /** Failure rate of the comparison runs ("normally"); NaN when there is nothing to compare with. */
  rateWithout: number;
  /** One-sided Fisher's exact p-value (more failures with the factor). 1 when untestable. */
  pValue: number;
  /** Benjamini–Hochberg adjusted p-value across the testable factors of the assay. */
  qValue: number;
  state: AnalysisState;
  /** False when the factor was in every run, so there is no comparison group. */
  testable: boolean;
  /** Suspects whose runs were set aside before testing this factor, so they can't mask or inflate it. */
  adjustedFor: FactorRef[];
  /** Other flagged factors that share at least `confoundShare` of this factor's runs. */
  confoundedWith: FactorRef[];
  strata: Stratum[];
  /** Work item keys of the runs behind runsWith/failsWith, oldest first. */
  runKeys: string[];
  /** This factor's runs that were set aside because they also used a suspect in `adjustedFor`. */
  setAsideRunKeys: string[];
}

export interface AssayAnalysis {
  assay: string;
  windowStart: string;
  asOf: string;
  totalRuns: number;
  testedRuns: number;
  baselineRate: number;
  /** How many factors had a comparison group and were tested (the size of the multiple-testing family). */
  testedFactors: number;
  factors: FactorStats[];
}

export interface AnalysisOptions {
  asOf: string;
  windowDays?: number;
  minRunsWatch?: number;
  minRunsSuspect?: number;
  /** Minimum gap between the failure rate with and without the factor (0.25 = 25 points). */
  minEffect?: number;
  alpha?: number;
  /** Share of a factor's runs that must overlap another flagged factor to call them confounded. */
  confoundShare?: number;
}

export type LotStatus = 'IN_USE' | 'WATCH' | 'SUSPECT' | 'QUARANTINED' | 'CONFIRMED_BAD' | 'CLEARED' | 'RETIRED';

/** A material in the lot register: reagent, calibrator, control or other. */
export interface Reagent {
  id: string;
  name: string;
  kind: MaterialKind;
  /** Shown to people as "manufacturer". */
  vendor: string;
  catalogNo: string;
}

export interface Lot {
  id: string;
  reagentId: string;
  lotNo: string;
  received?: string;
  expiry?: string;
  status: LotStatus;
  /** Date the current status was set (used to spot a cleared lot failing again). */
  statusSince?: string;
}

export interface Instrument {
  id: string;
  name: string;
}

export interface Protocol {
  id: string;
  name: string;
  version: string;
  assay: string;
}

export interface Catalog {
  reagents: Reagent[];
  lots: Lot[];
  instruments: Instrument[];
  protocols: Protocol[];
}
