/**
 * Load demo lab, Simulate runs, and Reset.
 *
 * The demo lab is 82 QC runs, each needing a work item and a `labrun` property, so
 * seeding is done in chunks: the Get started page calls `seedNext` until it reports
 * done, and shows progress. That keeps every invocation well inside the function
 * timeout and makes an interrupted load resumable rather than broken.
 *
 * Two flags, two meanings:
 * - `demo`: created here. Counted in every number and every draft, labelled
 *   "Demo data", and removed by Reset.
 * - `simulated`: the three synthetic runs that Simulate runs adds. Counted in the
 *   statistics, so the board moves, but left out of supplier complaints and
 *   traceability records, because no such QC run was performed. They carry `demo`
 *   too, so Reset removes them.
 */
import { buildDemoLab, simulateRuns } from '../core/demo/demoLab';
import { DemoLab, DemoRun } from '../core/demo/demoLab';
import { buildLabRunProperty } from '../core/labrun';
import { Catalog } from '../core/types';
import { deleteDemoData, getMeta, saveCatalog, saveRuns, setMeta } from '../db/repository';
import {
  createIssue,
  deleteIssue,
  neutralPriorityId,
  runIssueTypeId,
  writeLabRun,
} from '../jira/client';
import { removeSampleImportStep } from './imports';
import { removeDemoInvestigations } from './investigations';
import { invalidate, today } from './state';

const PLAN_KEY = 'demo.plan';
const KEYS_KEY = 'demo.keys';

/** Work items created per call. Each one is a create plus a property write. */
const CHUNK = 12;

interface SeedPlan {
  spaceKey: string;
  issueTypeId: string;
  asOf: string;
  total: number;
  startedAt: string;
  /** Neutral priority for this space, or null if it has none. Cosmetic. */
  priorityId?: string | null;
}

export interface SeedProgress {
  running: boolean;
  done: boolean;
  created: number;
  total: number;
  spaceKey: string | null;
  message: string;
}

const readPlan = async (): Promise<SeedPlan | null> => {
  const raw = await getMeta(PLAN_KEY);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as SeedPlan;
  } catch {
    return null;
  }
};

const readKeys = async (): Promise<string[]> => {
  const raw = await getMeta(KEYS_KEY);
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
};

const writeKeys = (keys: readonly string[]) => setMeta(KEYS_KEY, JSON.stringify(keys));

/** The demo lab for a plan. Deterministic, so every chunk rebuilds the same runs. */
const labFor = (plan: SeedPlan): DemoLab => buildDemoLab(plan.asOf);

export const seedStatus = async (): Promise<SeedProgress> => {
  const plan = await readPlan();
  const keys = await readKeys();
  if (plan === null) {
    return {
      running: false,
      done: false,
      created: keys.length,
      total: 0,
      spaceKey: null,
      message:
        keys.length === 0
          ? 'No demo lab loaded.'
          : `${keys.length} demo work items exist from an earlier load.`,
    };
  }
  const done = keys.length >= plan.total;
  return {
    running: !done,
    done,
    created: keys.length,
    total: plan.total,
    spaceKey: plan.spaceKey,
    message: done
      ? `The demo lab is loaded in ${plan.spaceKey}: ${keys.length} QC runs.`
      : `Loading the demo lab into ${plan.spaceKey}: ${keys.length} of ${plan.total} QC runs.`,
  };
};

/**
 * Starts a load. Refuses if one is already in progress or loaded, so a second click
 * cannot create 82 more work items.
 */
export const startSeed = async (spaceKey: string): Promise<SeedProgress> => {
  const clean = spaceKey.trim().toUpperCase();
  if (clean === '') throw new Error('Choose a space to load the demo lab into.');
  const existing = await readPlan();
  if (existing !== null) {
    const status = await seedStatus();
    if (status.done) {
      return {
        ...status,
        message: `The demo lab is already loaded in ${existing.spaceKey}. Use Reset first if you want to load it again.`,
      };
    }
    return status;
  }
  const asOf = today();
  const issueTypeId = await runIssueTypeId(clean);
  const lab = buildDemoLab(asOf);
  const plan: SeedPlan = {
    spaceKey: clean,
    issueTypeId,
    asOf,
    total: lab.runs.length,
    startedAt: new Date().toISOString(),
    // Cosmetic and fails soft: neutralPriorityId returns null rather than throwing,
    // and a priority Jira refuses is retried without it.
    //
    // Moving each run to a done status was tried and taken out again: it is one more
    // REST call per work item, which took the 82-run load from about 75 seconds to
    // about three and a half minutes. The load is driven from the browser a chunk at
    // a time, so every extra minute is another minute in which a judge can navigate
    // away and stall it. A tidier status is not worth that.
    priorityId: await neutralPriorityId(clean, issueTypeId),
  };
  await setMeta(PLAN_KEY, JSON.stringify(plan));
  await writeKeys([]);
  // The inventory is written up front so the very first run already has its lots.
  await saveCatalog(lab.catalog, true);
  invalidate();
  return {
    running: true,
    done: false,
    created: 0,
    total: plan.total,
    spaceKey: clean,
    message: `Loading the demo lab into ${clean}.`,
  };
};

/** Creates the next chunk of work items. Call until `done`. */
export const seedNext = async (): Promise<SeedProgress> => {
  const plan = await readPlan();
  if (plan === null) {
    return {
      running: false,
      done: false,
      created: 0,
      total: 0,
      spaceKey: null,
      message: 'Nothing to load. Choose a space and start again.',
    };
  }
  const keys = await readKeys();
  if (keys.length >= plan.total) return seedStatus();

  const lab = labFor(plan);
  const from = keys.length;
  const to = Math.min(from + CHUNK, plan.total);
  const written: DemoRun[] = [];

  for (let index = from; index < to; index += 1) {
    const demoRun = lab.runs[index];
    if (demoRun === undefined) break;
    const issueKey = await createIssue({
      projectKey: plan.spaceKey,
      issueTypeId: plan.issueTypeId,
      summary: demoRun.title,
      description:
        'Demo data, created by Lot Detective’s Load demo lab. A QC run on control material: no patient data. Remove it with Reset on the Get started page.',
      priorityId: plan.priorityId ?? null,
    });
    const run: DemoRun = { ...demoRun, key: issueKey, demo: true };
    await writeLabRun(
      issueKey,
      buildLabRunProperty(run, lab.catalog, { updatedAt: new Date().toISOString() }),
      'app',
    );
    written.push(run);
    keys.push(issueKey);
  }

  await saveRuns(written.map((run) => ({ ...run, title: run.title })));
  await writeKeys(keys);
  invalidate();
  return seedStatus();
};

export interface SimulateResult {
  created: string[];
  message: string;
}

/**
 * Simulate runs: three more failed hs-Troponin I QC runs with control lot QC-77, which
 * tips it from Watch to Suspect while a judge is watching.
 */
export const simulate = async (): Promise<SimulateResult> => {
  const plan = await readPlan();
  if (plan === null) {
    throw new Error('Load the demo lab first, then simulate more QC runs.');
  }
  const keys = await readKeys();
  if (keys.length < plan.total) {
    throw new Error('Wait for the demo lab to finish loading, then simulate more QC runs.');
  }
  const lab = labFor(plan);
  // Rebuild with the real keys so the synthetic runs follow the real history.
  const real = buildDemoLab(plan.asOf, (index) => keys[index] ?? `LAB-${index + 1}`);
  const extra = simulateRuns(real);
  const created: string[] = [];

  for (const demoRun of extra) {
    const issueKey = await createIssue({
      projectKey: plan.spaceKey,
      issueTypeId: plan.issueTypeId,
      summary: demoRun.title,
      description:
        'Simulated QC run, added by Lot Detective’s Simulate runs button. It counts in the statistics but never reaches a supplier complaint. Remove it with Reset.',
      priorityId: plan.priorityId ?? null,
    });
    const run: DemoRun = { ...demoRun, key: issueKey, demo: true, simulated: true };
    await writeLabRun(
      issueKey,
      buildLabRunProperty(run, lab.catalog, { updatedAt: new Date().toISOString() }),
      'app',
    );
    await saveRuns([{ ...run, title: run.title }]);
    created.push(issueKey);
    keys.push(issueKey);
  }
  await writeKeys(keys);
  invalidate();
  return {
    created,
    message: `Logged ${created.length} more failed hs-Troponin I QC runs with control lot QC-77 (${created.join(', ')}). Open Suspects: QC-77 has moved from Watch to Suspect.`,
  };
};

export interface ResetProgress {
  running: boolean;
  done: boolean;
  /** Work items still to delete. */
  remaining: number;
  deleted: number;
  failed: string[];
  message: string;
}

const DELETED_KEY = 'demo.deleted';
const FAILED_KEY = 'demo.failed';

const readCount = async (key: string): Promise<number> => {
  const raw = await getMeta(key);
  const parsed = Number(raw ?? '0');
  return Number.isFinite(parsed) ? parsed : 0;
};

const readFailed = async (): Promise<string[]> => {
  const raw = await getMeta(FAILED_KEY);
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
};

/** Work items deleted per call. A Forge function has 25 seconds, and 82 deletes do not fit. */
const DELETE_CHUNK = 10;

/**
 * Removes the next few demo work items. Call until `done`, exactly like the load.
 *
 * Reset used to delete all 82 in one invocation and hit the 25-second function
 * timeout, leaving the demo lab half-removed and the page reporting nothing wrong.
 * Working through the stored key list a chunk at a time also makes an interrupted
 * reset resumable: whatever is left is still on the list.
 */
export const resetNext = async (): Promise<ResetProgress> => {
  const keys = await readKeys();
  let deleted = await readCount(DELETED_KEY);
  const failed = await readFailed();

  if (keys.length === 0) {
    // The sample import is Lot Detective's own data too, so Reset takes it with the
    // demo lab. One chunk per call, like the rest of this loop. A person's own
    // import is theirs and only their Remove this import button touches it.
    const sample = await removeSampleImportStep();
    if (!sample.done) {
      invalidate();
      return {
        running: true,
        done: false,
        remaining: 1,
        deleted,
        failed,
        message: 'Removing the sample QC runs.',
      };
    }

    // Everything Jira-side is gone; clear what Lot Detective stored about it.
    // Investigations opened on demo lots are part of the demo, so they go too. One a
    // person opened on their own lot is theirs, and Reset never touches it.
    const investigations = await removeDemoInvestigations();
    await deleteDemoData();
    await setMeta(PLAN_KEY, 'null');
    await setMeta(DELETED_KEY, '0');
    await setMeta(FAILED_KEY, '[]');
    invalidate();
    return {
      running: false,
      done: true,
      remaining: 0,
      deleted,
      failed,
      message:
        failed.length === 0
          ? `Removed ${deleted} demo work items${investigations > 0 ? `, ${investigations} investigation${investigations === 1 ? '' : 's'},` : ' and'} everything Lot Detective stored about them. Anything a person logged is untouched.`
          : `Removed ${deleted} demo work items. ${failed.length} could not be deleted (${failed.slice(0, 5).join(', ')}); delete them in Jira yourself.`,
    };
  }

  const batch = keys.slice(0, DELETE_CHUNK);
  const stillFailing: string[] = [];
  for (const key of batch) {
    try {
      await deleteIssue(key);
      deleted += 1;
    } catch (error) {
      console.error(`Could not delete ${key}`, error);
      stillFailing.push(key);
    }
  }
  const remaining = keys.slice(batch.length);
  await writeKeys(remaining);
  await setMeta(DELETED_KEY, String(deleted));
  if (stillFailing.length > 0) {
    await setMeta(FAILED_KEY, JSON.stringify([...failed, ...stillFailing]));
  }
  invalidate();
  return {
    running: remaining.length > 0,
    done: false,
    remaining: remaining.length,
    deleted,
    failed: [...failed, ...stillFailing],
    message: `Removing the demo lab: ${deleted} gone, ${remaining.length} to go.`,
  };
};
