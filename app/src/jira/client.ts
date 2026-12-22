/**
 * Every call to Jira. Kept in one file so the scopes the app needs are obvious:
 * read:jira-work and write:jira-work, and nothing else.
 *
 * asUser for anything a person triggers, so Jira's own permissions decide what they
 * can see and change. asApp only for the demo seeder, which deliberately creates work
 * items on the app's behalf, and for the panel's collapsed lozenge, which Jira renders
 * without a user request behind it.
 */
import api, { route } from '@forge/api';
import { LABRUN_PROPERTY_KEY, LabRunProperty } from '../core/labrun';

type Caller = 'user' | 'app';

const caller = (as: Caller) => (as === 'app' ? api.asApp() : api.asUser());

const failed = async (what: string, response: { status: number; text: () => Promise<string> }) => {
  const detail = await response.text();
  return new Error(`${what} failed: Jira answered ${response.status} ${detail.slice(0, 400)}`);
};

/* ----------------------------------------------------------- run properties */

export const readLabRun = async (
  issueKey: string,
  as: Caller = 'user',
): Promise<unknown | null> => {
  const response = await caller(as).requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/${LABRUN_PROPERTY_KEY}`,
    { headers: { Accept: 'application/json' } },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw await failed(`Reading the run on ${issueKey}`, response);
  const body = (await response.json()) as { value?: unknown };
  return body.value ?? null;
};

export const writeLabRun = async (
  issueKey: string,
  value: LabRunProperty,
  as: Caller = 'user',
): Promise<void> => {
  const response = await caller(as).requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/${LABRUN_PROPERTY_KEY}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    },
  );
  if (!response.ok) throw await failed(`Saving the run on ${issueKey}`, response);
};

export const deleteLabRun = async (issueKey: string): Promise<void> => {
  const response = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/issue/${issueKey}/properties/${LABRUN_PROPERTY_KEY}`,
      { method: 'DELETE' },
    );
  // 404 means it is already gone, which is the state we wanted.
  if (!response.ok && response.status !== 404) {
    throw await failed(`Removing the run from ${issueKey}`, response);
  }
};

/* ------------------------------------------------------------------ search */

export interface JqlHit {
  key: string;
  summary: string;
}

export const searchJql = async (
  jql: string,
  maxResults = 50,
  as: Caller = 'user',
): Promise<JqlHit[]> => {
  const response = await caller(as).requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql, maxResults, fields: ['summary'] }),
  });
  if (!response.ok) throw await failed(`The search ${jql}`, response);
  const body = (await response.json()) as {
    issues?: { key: string; fields?: { summary?: string } }[];
  };
  return (body.issues ?? []).map((issue) => ({
    key: issue.key,
    summary: issue.fields?.summary ?? '',
  }));
};

/* ---------------------------------------------------------------- projects */

export interface SpaceOption {
  id: string;
  key: string;
  name: string;
}

/** The spaces a person can pick to seed the demo lab into. */
export const listSpaces = async (): Promise<SpaceOption[]> => {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/search?maxResults=50&orderBy=key`, {
      headers: { Accept: 'application/json' },
    });
  if (!response.ok) throw await failed('Listing the spaces', response);
  const body = (await response.json()) as {
    values?: { id: string; key: string; name: string }[];
  };
  return (body.values ?? []).map((project) => ({
    id: project.id,
    key: project.key,
    name: project.name,
  }));
};

/** The first issue type in a space that can hold a run (a task, not a subtask). */
export const runIssueTypeId = async (projectKey: string): Promise<string> => {
  const response = await api
    .asApp()
    .requestJira(
      route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`,
      { headers: { Accept: 'application/json' } },
    );
  if (!response.ok) throw await failed(`Reading the issue types of ${projectKey}`, response);
  const body = (await response.json()) as {
    issueTypes?: { id: string; name: string; subtask?: boolean }[];
  };
  const types = (body.issueTypes ?? []).filter((type) => type.subtask !== true);
  const preferred =
    types.find((type) => type.name.toLowerCase() === 'task') ??
    types.find((type) => type.name.toLowerCase() === 'story') ??
    types[0];
  if (preferred === undefined) {
    throw new Error(
      `No usable work item type in ${projectKey}. Pick a space that has a task type.`,
    );
  }
  return preferred.id;
};

/* ------------------------------------------------------------ work items */

export interface CreateRunIssue {
  projectKey: string;
  issueTypeId: string;
  summary: string;
  description?: string;
  /** Optional. If Jira refuses it, the work item is created without it. */
  priorityId?: string | null;
}

/** Creates one work item for a run. asApp, because the seeder is the app's own doing. */
export const createIssue = async (input: CreateRunIssue): Promise<string> => {
  const fields: Record<string, unknown> = {
    project: { key: input.projectKey },
    issuetype: { id: input.issueTypeId },
    summary: input.summary.slice(0, 250),
  };
  if (input.description !== undefined) {
    fields.description = {
      type: 'doc',
      version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: input.description }] },
      ],
    };
  }
  const post = async (withFields: Record<string, unknown>) =>
    api.asApp().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ fields: withFields }),
    });

  let response = await post(
    input.priorityId == null ? fields : { ...fields, priority: { id: input.priorityId } },
  );
  if (!response.ok && input.priorityId != null) {
    // Priority is cosmetic. A space that refuses the field must still get its run.
    console.warn(
      `Creating a run in ${input.projectKey} with a priority was refused; retrying without it`,
    );
    response = await post(fields);
  }
  if (!response.ok) throw await failed(`Creating a run in ${input.projectKey}`, response);
  const body = (await response.json()) as { key: string };
  return body.key;
};

/**
 * A neutral priority for this space, if the create screen offers one. A demo QC run
 * that passed should not sit on a judge's board marked Critical just because that is
 * the site default.
 *
 * Read from createmeta rather than /priority/search, which needs
 * manage:jira-configuration — a scope this app does not have and will not add. This
 * also answers the better question: not "what priorities exist" but "what may this
 * create screen actually be given".
 *
 * Returns null when the field is absent or has no neutral option, and the caller then
 * leaves the default alone.
 */
export const neutralPriorityId = async (
  projectKey: string,
  issueTypeId: string,
): Promise<string | null> => {
  try {
    const response = await api
      .asApp()
      .requestJira(
        route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes/${issueTypeId}?maxResults=200`,
        { headers: { Accept: 'application/json' } },
      );
    if (!response.ok) {
      console.warn(
        `No create metadata for ${projectKey}: Jira answered ${response.status}. Leaving the default priority.`,
      );
      return null;
    }
    const body = (await response.json()) as {
      fields?: { fieldId?: string; allowedValues?: { id?: string; name?: string }[] }[];
    };
    const priority = (body.fields ?? []).find((field) => field.fieldId === 'priority');
    if (priority === undefined) {
      console.log(`${projectKey} has no priority field on create; leaving it alone.`);
      return null;
    }
    const allowed = priority.allowedValues ?? [];
    const neutral =
      allowed.find((value) => /^medium$/i.test(value.name ?? '')) ??
      allowed.find((value) => /^normal$/i.test(value.name ?? ''));
    if (neutral?.id === undefined) {
      console.log(`${projectKey} offers no neutral priority; leaving the default.`);
      return null;
    }
    console.log(`Demo QC runs in ${projectKey} will use priority ${neutral.name}.`);
    return neutral.id;
  } catch (error) {
    console.warn(`Could not read the create metadata of ${projectKey}`, error);
    return null;
  }
};

export const INVESTIGATION_PROPERTY_KEY = 'lotdetective-investigation';

export interface CreatedIssue {
  key: string;
  id: string;
}

/**
 * Creates one work item as the person pressing the button, so they are its reporter.
 * The description is Atlassian Document Format, built in src/core.
 */
export const createIssueAsUser = async (input: {
  projectKey: string;
  issueTypeId: string;
  summary: string;
  description: Record<string, unknown>;
  priorityId?: string | null;
}): Promise<CreatedIssue> => {
  const fields: Record<string, unknown> = {
    project: { key: input.projectKey },
    issuetype: { id: input.issueTypeId },
    summary: input.summary.slice(0, 250),
    description: input.description,
  };
  const post = async (withFields: Record<string, unknown>) =>
    api.asUser().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ fields: withFields }),
    });
  let response = await post(
    input.priorityId == null ? fields : { ...fields, priority: { id: input.priorityId } },
  );
  if (!response.ok && input.priorityId != null) {
    response = await post(fields);
  }
  if (!response.ok) throw await failed(`Creating a work item in ${input.projectKey}`, response);
  const body = (await response.json()) as { key: string; id: string };
  return { key: body.key, id: body.id };
};

/** Marks a work item as Lot Detective's investigation into a lot. */
export const writeInvestigationProperty = async (
  issueKey: string,
  value: { lotId: string; lotNo: string; openedAt: string },
): Promise<void> => {
  const response = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/issue/${issueKey}/properties/${INVESTIGATION_PROPERTY_KEY}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value),
      },
    );
  if (!response.ok) {
    // The mark is how the app recognises the work item later, but a work item without
    // it is still a usable investigation: the row in Forge SQL is the real record.
    console.warn(`Could not mark ${issueKey} as an investigation: ${response.status}`);
  }
};

/** The id of the "Relates" link type, or null if this site has none. */
export const relatesLinkTypeId = async (): Promise<string | null> => {
  try {
    const response = await api
      .asUser()
      .requestJira(route`/rest/api/3/issueLinkType`, {
        headers: { Accept: 'application/json' },
      });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      issueLinkTypes?: { id: string; name: string }[];
    };
    const relates = (body.issueLinkTypes ?? []).find((type) =>
      /^relates$/i.test(type.name),
    );
    return relates?.id ?? null;
  } catch (error) {
    console.warn('Could not read the link types of this site', error);
    return null;
  }
};

/** Links two work items. Never throws: a missing link must not fail a creation. */
export const linkIssues = async (
  linkTypeId: string,
  inwardKey: string,
  outwardKey: string,
): Promise<boolean> => {
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/issueLink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: { id: linkTypeId },
        inwardIssue: { key: inwardKey },
        outwardIssue: { key: outwardKey },
      }),
    });
    return response.ok;
  } catch (error) {
    console.warn(`Could not link ${inwardKey} to ${outwardKey}`, error);
    return false;
  }
};

export interface IssueStatus {
  key: string;
  status: string;
  category: string;
}

/** A work item's live status, or null when it no longer exists. */
export const readIssueStatus = async (issueKey: string): Promise<IssueStatus | null> => {
  try {
    const response = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}?fields=status`, {
        headers: { Accept: 'application/json' },
      });
    if (response.status === 404) return null;
    if (!response.ok) return null;
    const body = (await response.json()) as {
      fields?: { status?: { name?: string; statusCategory?: { key?: string } } };
    };
    return {
      key: issueKey,
      status: body.fields?.status?.name ?? 'Unknown',
      category: body.fields?.status?.statusCategory?.key ?? 'undefined',
    };
  } catch (error) {
    console.warn(`Could not read the status of ${issueKey}`, error);
    return null;
  }
};

export const deleteIssue = async (issueKey: string): Promise<void> => {
  const response = await api
    .asApp()
    .requestJira(route`/rest/api/3/issue/${issueKey}?deleteSubtasks=true`, {
      method: 'DELETE',
    });
  // 404 means somebody removed it already, which is the state we wanted.
  if (!response.ok && response.status !== 404) {
    throw await failed(`Deleting ${issueKey}`, response);
  }
};

/**
 * Adds one comment to a run. Used only by "Tell the run owners", which a person opts
 * into per lot; the app never comments on its own initiative.
 */
export const addComment = async (issueKey: string, text: string): Promise<void> => {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        body: {
          type: 'doc',
          version: 1,
          content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
        },
      }),
    });
  if (!response.ok) throw await failed(`Commenting on ${issueKey}`, response);
};
