/**
 * Bring your own QC runs: checking a pasted table, turning it into work items, and
 * taking one import back out again.
 *
 * The same shape as the demo loader, for the same reason: a Forge function has 25
 * seconds, and 300 work items do not fit in one. The page calls `importNext` until it
 * reports done and shows progress, so leaving the tab pauses the import rather than
 * breaking it. A row can never be created twice, because the loop only ever reads
 * rows that have no work item key yet.
 *
 * Everything here is created as the person, not as the app: their import, their work
 * items, their name on them.
 */
import { buildImportPlan, ImportPlan, MAX_IMPORT_ROWS, parseImport } from '../core/importcsv';
import { readableDate } from '../core/dates';
import { sampleImportCsv } from '../core/demo/sampleImport';
import { makeId } from '../core/ids';
import { buildLabRunProperty } from '../core/labrun';
import { Catalog, Outcome } from '../core/types';
import {
  createImport,
  deleteImportBatch,
  deleteSampleCatalog,
  forgetImportedRuns,
  getImport,
  importIssueKeys,
  loadCatalog,
  loadImports,
  markImportRow,
  markImportedLots,
  pendingImportRows,
  sampleImportedRunKeys,
  saveCatalog,
  saveRuns,
  StoredImport,
} from '../db/repository';
import {
  createIssueAsUser,
  deleteIssue,
  neutralPriorityId,
  runIssueTypeId,
  writeLabRun,
} from '../jira/client';
import { invalidate, today } from './state';

/** Work items per call: a create plus a property write, same as the demo loader. */
const CHUNK = 10;

/** Work items deleted per call when an import is removed. */
const DELETE_CHUNK = 10;

interface RowPayload {
  assay: string;
  date: string;
  lotIds: string[];
  instrumentId?: string;
  protocolId?: string;
  outcome: Outcome;
  title: string;
  note: string;
}

export interface ImportPreview {
  ok: boolean;
  /** Rows that can be created. */
  rows: number;
  /** Data lines found, good and bad. */
  seen: number;
  problems: Array<{ rowNo: number; message: string }>;
  ignoredColumns: string[];
  /** A few rows, as the preview table shows them. */
  sample: Array<{
    rowNo: number;
    date: string;
    assay: string;
    outcome: Outcome;
    analyzer: string;
    lots: string;
  }>;
  tests: string[];
  newMaterials: number;
  newLots: number;
  message: string;
}

const planOf = (text: string, asOf: string): { plan: ImportPlan; parse: ReturnType<typeof parseImport> } => {
  const parse = parseImport(text, asOf);
  return { plan: buildImportPlan(parse.rows), parse };
};

/** Reads the paste and says what would be created. Writes nothing. */
export const previewImport = (text: string): ImportPreview => {
  const asOf = today();
  const { plan, parse } = planOf(text, asOf);
  const tests = [...new Set(parse.rows.map((row) => row.assay))].sort();
  const sample = parse.rows.slice(0, 8).map((row) => ({
    rowNo: row.rowNo,
    date: row.date,
    assay: row.assay,
    outcome: row.outcome,
    analyzer: row.analyzer,
    lots: row.lots.map((lot) => `${lot.material} ${lot.lotNo}`).join(', '),
  }));
  const ok = parse.problems.length === 0 && parse.rows.length > 0;
  const message = ok
    ? `${parse.rows.length} QC run${parse.rows.length === 1 ? '' : 's'} ready, 0 problems.`
    : parse.rows.length === 0
      ? `Nothing can be imported yet: ${parse.problems.length} problem${parse.problems.length === 1 ? '' : 's'} to fix.`
      : `${parse.rows.length} of ${parse.seen} row${parse.seen === 1 ? '' : 's'} can be imported. Fix the ${parse.problems.length} problem${parse.problems.length === 1 ? '' : 's'} below, or import the good rows.`;
  return {
    ok,
    rows: parse.rows.length,
    seen: parse.seen,
    problems: parse.problems,
    ignoredColumns: parse.ignoredColumns,
    sample,
    tests,
    newMaterials: plan.catalog.reagents.length,
    newLots: plan.catalog.lots.length,
    message,
  };
};

export interface ImportProgress {
  id: string | null;
  running: boolean;
  done: boolean;
  created: number;
  total: number;
  spaceKey: string | null;
  message: string;
}

const progressOf = (batch: StoredImport | null): ImportProgress => {
  if (batch === null) {
    return { id: null, running: false, done: true, created: 0, total: 0, spaceKey: null, message: '' };
  }
  const done = batch.created >= batch.total;
  return {
    id: batch.id,
    running: !done,
    done,
    created: batch.created,
    total: batch.total,
    spaceKey: batch.spaceKey,
    message: done
      ? `Imported ${batch.created} QC run${batch.created === 1 ? '' : 's'} into ${batch.spaceKey}.`
      : `Importing into ${batch.spaceKey}: ${batch.created} of ${batch.total} QC runs.`,
  };
};

/** The batch still being created, if there is one. */
const unfinished = async (): Promise<StoredImport | null> =>
  (await loadImports()).find((batch) => batch.created < batch.total) ?? null;

export const importStatus = async (): Promise<ImportProgress> => progressOf(await unfinished());

/**
 * Starts an import. Refuses while another one is unfinished, so a second press cannot
 * interleave two batches into the same space.
 */
export const startImport = async (
  text: string,
  spaceKey: string,
  sample: boolean,
): Promise<ImportProgress> => {
  const clean = spaceKey.trim().toUpperCase();
  if (clean === '') throw new Error('Choose a space to import the QC runs into.');
  const open = await unfinished();
  if (open !== null) return progressOf(open);

  const asOf = today();
  const { plan, parse } = planOf(text, asOf);
  if (parse.rows.length === 0) {
    throw new Error('There is nothing to import yet. Press Check and fix what it lists.');
  }
  if (parse.rows.length > MAX_IMPORT_ROWS) {
    throw new Error(`Only ${MAX_IMPORT_ROWS} QC runs can be imported at once.`);
  }

  const issueTypeId = await runIssueTypeId(clean);
  const id = makeId('imp', asOf, String(Date.now()));
  const label = `${parse.rows.length} QC run${parse.rows.length === 1 ? '' : 's'}${
    sample ? ' from the sample' : ''
  }, imported on ${readableDate(asOf)}`;

  // The register is written up front so the very first run already has its lots, and
  // so the lots show Source: Imported even if the import is interrupted.
  await saveCatalog(plan.catalog as Catalog, false);
  await markImportedLots(
    plan.catalog.lots.map((lot) => lot.id),
    sample,
  );

  await createImport(
    {
      id,
      label,
      spaceKey: clean,
      issueTypeId,
      priorityId: await neutralPriorityId(clean, issueTypeId),
      total: plan.runs.length,
      sample,
    },
    plan.runs.map((run, index) => ({
      rowNo: index,
      payload: JSON.stringify({
        assay: run.assay,
        date: run.date,
        lotIds: run.lotIds,
        instrumentId: run.instrumentId,
        protocolId: run.protocolId,
        outcome: run.outcome,
        title: run.title,
        note: run.note,
      } satisfies RowPayload),
    })),
  );
  invalidate();
  return {
    id,
    running: true,
    done: false,
    created: 0,
    total: plan.runs.length,
    spaceKey: clean,
    message: `Importing ${plan.runs.length} QC runs into ${clean}.`,
  };
};

/** Creates the next chunk of work items. Call until `done`. */
export const importNext = async (): Promise<ImportProgress> => {
  const batch = await unfinished();
  if (batch === null) return importStatus();
  const rows = await pendingImportRows(batch.id, CHUNK);
  if (rows.length === 0) return progressOf(await getImport(batch.id));

  const catalog = await loadCatalog();
  for (const row of rows) {
    const payload = JSON.parse(row.payload) as RowPayload;
    const created = await createIssueAsUser({
      projectKey: batch.spaceKey,
      issueTypeId: batch.issueTypeId,
      summary: `${payload.title} on ${readableDate(payload.date)}`,
      description: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Imported into Lot Detective from a pasted QC export. A QC run on control material: no patient data. Remove it with Remove this import on the Get started page.',
              },
            ],
          },
        ],
      },
      priorityId: batch.priorityId,
    });
    const run = {
      key: created.key,
      assay: payload.assay,
      date: payload.date,
      lotIds: payload.lotIds,
      instrumentId: payload.instrumentId,
      protocolId: payload.protocolId,
      outcome: payload.outcome,
    };
    await writeLabRun(
      created.key,
      buildLabRunProperty(run, catalog, {
        updatedAt: new Date().toISOString(),
        notes: payload.note === '' ? undefined : payload.note,
      }),
      'user',
    );
    await saveRuns([{ ...run, title: payload.title, notes: payload.note || undefined }]);
    // Marked last: if anything above throws, the row is still pending and the next
    // call retries it. A row is only ever counted once it exists in Jira.
    await markImportRow(batch.id, row.rowNo, created.key);
  }
  invalidate();
  return progressOf(await getImport(batch.id));
};

export interface ImportBatchView {
  id: string;
  label: string;
  spaceKey: string;
  total: number;
  created: number;
  done: boolean;
  sample: boolean;
}

export const listImports = async (): Promise<ImportBatchView[]> =>
  (await loadImports()).map((batch) => ({
    id: batch.id,
    label: batch.label,
    spaceKey: batch.spaceKey,
    total: batch.total,
    created: batch.created,
    done: batch.created >= batch.total,
    sample: batch.sample,
  }));

export interface RemoveProgress {
  running: boolean;
  done: boolean;
  remaining: number;
  deleted: number;
  message: string;
}

/**
 * Removes the next few of one import's work items. Call until `done`, exactly like
 * Reset. Only this batch's work items are touched; the demo lab, anything logged by
 * hand and any other import are left alone.
 */
export const removeImportNext = async (importId: string): Promise<RemoveProgress> => {
  const batch = await getImport(importId);
  if (batch === null) {
    return { running: false, done: true, remaining: 0, deleted: 0, message: 'That import is already gone.' };
  }
  const keys = await importIssueKeys(importId);
  if (keys.length === 0) {
    await deleteImportBatch(importId);
    invalidate();
    return {
      running: false,
      done: true,
      remaining: 0,
      deleted: 0,
      message: `Removed the import of ${batch.total} QC runs. The materials and lots it added are still in the lot register.`,
    };
  }
  const group = keys.slice(0, DELETE_CHUNK);
  const gone: string[] = [];
  for (const key of group) {
    try {
      await deleteIssue(key);
    } catch (error) {
      // Already gone, or no longer ours to delete. Either way it stops being counted.
      console.warn(`Could not delete ${key} while removing an import`, error);
    }
    gone.push(key);
  }
  await forgetImportedRuns(importId, gone);
  const left = keys.length - gone.length;
  invalidate();
  if (left > 0) {
    return {
      running: true,
      done: false,
      remaining: left,
      deleted: gone.length,
      message: `Removing the import: ${left} to go.`,
    };
  }
  // The last work item has gone, so the batch's own bookkeeping can go with it.
  await deleteImportBatch(importId);
  return {
    running: false,
    done: true,
    remaining: 0,
    deleted: gone.length,
    message: `Removed the import of ${batch.total} QC runs. The materials and lots it added are still in the lot register.`,
  };
};

/**
 * One chunk of the sample import's removal. Reset removes the sample along with the
 * demo lab, because both are Lot Detective's own data; a person's own import is
 * theirs and only their Remove this import button touches it.
 *
 * One chunk per call, so Reset's loop stays inside the function timeout.
 */
export const removeSampleImportStep = async (): Promise<{ done: boolean; deleted: number; remaining: number }> => {
  const batch = (await loadImports()).find((candidate) => candidate.sample);
  if (batch !== undefined) {
    const step = await removeImportNext(batch.id);
    if (!step.done) return { done: false, deleted: step.deleted, remaining: step.remaining };
    return { done: false, deleted: step.deleted, remaining: 1 };
  }

  // A sweep by lot, not by batch. It catches the sample's QC runs even when its
  // batch is no longer there to list them, so Reset can always put the site back.
  const stray = await sampleImportedRunKeys(DELETE_CHUNK);
  if (stray.length > 0) {
    for (const key of stray) {
      try {
        await deleteIssue(key);
      } catch (error) {
        console.warn(`Could not delete ${key} while removing the sample QC runs`, error);
      }
    }
    await forgetImportedRuns('', stray);
    return { done: false, deleted: stray.length, remaining: stray.length };
  }

  // Nothing left in Jira: take the sample's materials and lots out of the register
  // too, so the board is back exactly as it was.
  const sample = buildImportPlan(parseImport(sampleImportCsv(today()), today()).rows);
  await deleteSampleCatalog({
    lots: sample.catalog.lots.map((lot) => lot.id),
    reagents: sample.catalog.reagents.map((reagent) => reagent.id),
    instruments: sample.catalog.instruments.map((instrument) => instrument.id),
    protocols: sample.catalog.protocols.map((protocol) => protocol.id),
  });
  return { done: true, deleted: 0, remaining: 0 };
};
