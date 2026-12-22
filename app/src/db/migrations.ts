/**
 * The Forge SQL schema, as an ordered, append-only list of DDL operations.
 *
 * Rules from the Forge SQL docs that this file follows:
 * - the app has exactly one migrationRunner invocation, and it lives here;
 * - every statement is idempotent, so a retry costs nothing;
 * - an operation name is never renamed or reordered once deployed; changes append.
 *
 * No foreign keys: Forge SQL does not support them. Joins still work; cascading
 * deletes are done explicitly in the repository.
 */
import { migrationRunner } from '@forge/sql';

/** Materials: reagents, calibrators, controls and anything else on board. */
const V001_REAGENTS = `CREATE TABLE IF NOT EXISTS reagents (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  kind VARCHAR(20) NOT NULL DEFAULT 'OTHER',
  vendor VARCHAR(200) NULL,
  catalog_no VARCHAR(100) NULL,
  demo TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL
)`;

const V002_LOTS = `CREATE TABLE IF NOT EXISTS lots (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  reagent_id VARCHAR(64) NOT NULL,
  lot_no VARCHAR(100) NOT NULL,
  received DATE NULL,
  expiry DATE NULL,
  status VARCHAR(20) NOT NULL,
  status_since DATE NULL,
  status_reason VARCHAR(500) NULL,
  demo TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL,
  KEY idx_lots_reagent (reagent_id),
  KEY idx_lots_lot_no (lot_no),
  KEY idx_lots_status (status)
)`;

/** Analyzers. */
const V003_INSTRUMENTS = `CREATE TABLE IF NOT EXISTS instruments (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  demo TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL
)`;

/** Procedures and their versions. */
const V004_PROTOCOLS = `CREATE TABLE IF NOT EXISTS protocols (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  version VARCHAR(50) NOT NULL,
  assay VARCHAR(200) NOT NULL,
  url VARCHAR(500) NULL,
  demo TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL
)`;

/**
 * QC runs. `demo` marks a run created by Load demo lab: it counts in every number and
 * is removed by Reset. `simulated` marks a synthetic run added by Simulate runs: it
 * counts in the statistics but is left out of supplier complaints and traceability
 * records, because no such QC run was performed. Simulate's runs carry both.
 */
const V005_RUNS = `CREATE TABLE IF NOT EXISTS runs (
  issue_key VARCHAR(50) NOT NULL PRIMARY KEY,
  assay VARCHAR(200) NOT NULL,
  run_date DATE NOT NULL,
  instrument_id VARCHAR(64) NULL,
  protocol_id VARCHAR(64) NULL,
  outcome VARCHAR(20) NOT NULL,
  measured_value DECIMAL(18,6) NULL,
  title VARCHAR(500) NULL,
  notes VARCHAR(2000) NULL,
  demo TINYINT(1) NOT NULL DEFAULT 0,
  simulated TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL,
  KEY idx_runs_assay_date (assay, run_date),
  KEY idx_runs_outcome (outcome),
  KEY idx_runs_demo (demo)
)`;

const V006_RUN_MATERIALS = `CREATE TABLE IF NOT EXISTS run_materials (
  issue_key VARCHAR(50) NOT NULL,
  lot_id VARCHAR(64) NOT NULL,
  PRIMARY KEY (issue_key, lot_id),
  KEY idx_run_materials_lot (lot_id)
)`;

/** One row per control run a person planned against a suspect. */
const V007_CONTROLS = `CREATE TABLE IF NOT EXISTS controls (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  factor_type VARCHAR(20) NOT NULL,
  factor_id VARCHAR(64) NOT NULL,
  assay VARCHAR(200) NOT NULL,
  plan VARCHAR(2000) NULL,
  comparison_lot_id VARCHAR(64) NULL,
  suspect_outcome VARCHAR(20) NULL,
  comparison_outcome VARCHAR(20) NULL,
  verdict VARCHAR(20) NULL,
  decided_on DATE NULL,
  created_at DATETIME NOT NULL,
  KEY idx_controls_factor (factor_type, factor_id)
)`;

/** Small key-value table for the seeder's bookkeeping, so Reset knows what to remove. */
const V008_APP_META = `CREATE TABLE IF NOT EXISTS app_meta (
  meta_key VARCHAR(100) NOT NULL PRIMARY KEY,
  meta_value TEXT NULL,
  updated_at DATETIME NOT NULL
)`;

/**
 * One open investigation per lot, enforced by the primary key as well as by the
 * resolver: two presses, or two people, can never create two work items for the same
 * lot. Appended rather than folded into v002, because the schema is deployed.
 */
const V009_INVESTIGATIONS = `CREATE TABLE IF NOT EXISTS investigations (
  lot_id VARCHAR(64) NOT NULL PRIMARY KEY,
  issue_key VARCHAR(50) NOT NULL,
  issue_id VARCHAR(50) NULL,
  opened_at DATETIME NOT NULL,
  demo TINYINT(1) NOT NULL DEFAULT 0,
  KEY idx_investigations_demo (demo)
)`;

/**
 * One row per import a person made: a batch, so Remove this import can take exactly
 * that batch's work items away and nothing else.
 */
const V010_IMPORTS = `CREATE TABLE IF NOT EXISTS imports (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  label VARCHAR(200) NOT NULL,
  space_key VARCHAR(50) NOT NULL,
  issue_type_id VARCHAR(50) NOT NULL,
  priority_id VARCHAR(50) NULL,
  total INT NOT NULL,
  sample TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  KEY idx_imports_sample (sample)
)`;

/**
 * The rows waiting to become work items. `issue_key` is NULL until the row has been
 * created, which is what makes an interrupted import resumable and what stops a row
 * ever being created twice: the loop only ever reads rows that have no key yet.
 */
const V011_IMPORT_ROWS = `CREATE TABLE IF NOT EXISTS import_rows (
  import_id VARCHAR(64) NOT NULL,
  row_no INT NOT NULL,
  payload TEXT NOT NULL,
  issue_key VARCHAR(50) NULL,
  PRIMARY KEY (import_id, row_no),
  KEY idx_import_rows_pending (import_id, issue_key)
)`;

/**
 * Lots an import introduced, so the register can say Source: Imported. Kept when the
 * batch's work items are removed, because the lot itself stays in the register.
 */
const V012_IMPORTED_LOTS = `CREATE TABLE IF NOT EXISTS imported_lots (
  lot_id VARCHAR(64) NOT NULL PRIMARY KEY,
  sample TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL
)`;

/** The one and only migrationRunner invocation in this app. */
const schema = migrationRunner
  .enqueue('v001_create_reagents', V001_REAGENTS)
  .enqueue('v002_create_lots', V002_LOTS)
  .enqueue('v003_create_instruments', V003_INSTRUMENTS)
  .enqueue('v004_create_protocols', V004_PROTOCOLS)
  .enqueue('v005_create_runs', V005_RUNS)
  .enqueue('v006_create_run_materials', V006_RUN_MATERIALS)
  .enqueue('v007_create_controls', V007_CONTROLS)
  .enqueue('v008_create_app_meta', V008_APP_META)
  .enqueue('v009_create_investigations', V009_INVESTIGATIONS)
  .enqueue('v010_create_imports', V010_IMPORTS)
  .enqueue('v011_create_import_rows', V011_IMPORT_ROWS)
  .enqueue('v012_create_imported_lots', V012_IMPORTED_LOTS);

export interface MigrationReport {
  applied: string[];
  total: number;
}

/**
 * The in-flight or completed migration, shared by every caller in this function
 * instance.
 *
 * A boolean flag is not enough: it can only be set after the migration resolves, so
 * concurrent callers — `loadState` fetches the register, the runs and the lot reasons
 * together — would each start their own run and race each other's DDL. Caching the
 * promise means the first caller does the work and the rest await the same result.
 *
 * A failure is not cached, or a single bad moment would leave the app unable to
 * recover without a redeploy.
 */
let schemaRun: Promise<MigrationReport> | null = null;

/** Applies anything outstanding. Cheap to call on every read; the runner skips what it has already applied. */
export const ensureSchema = async (): Promise<MigrationReport> => {
  if (schemaRun === null) {
    schemaRun = (async (): Promise<MigrationReport> => {
      const applied = await schema.run();
      const all = await migrationRunner.list();
      return { applied: (applied ?? []).map(String), total: all.length };
    })().catch((error: unknown) => {
      schemaRun = null;
      throw error;
    });
  }
  return schemaRun;
};

/** The scheduled trigger entry point. */
export const runMigration = async (): Promise<void> => {
  try {
    const report = await ensureSchema();
    console.log(
      `Lot Detective schema: ${report.applied.length} applied now, ${report.total} in place`,
    );
  } catch (error) {
    console.error('Lot Detective schema migration failed', error);
    throw error;
  }
};
