// Jira REST as the signed-in user. Scopes (verified with the Forge MCP get-api-required-scopes tool):
// read:jira-user (myself, user search), read:jira-work (issue, JQL), write:jira-work (assign,
// comment, create). Writes are only called from UI flows after explicit approval (CLAUDE.md).

import api, { route } from '@forge/api';
import { restResult, sendWithRetry, type RestResult } from '../core/rest';

export interface JiraUser {
  accountId: string;
  accountType: string;
  displayName: string;
  active: boolean;
  /** Only for the person themselves, or if their profile shows it. */
  timeZone?: string;
  /** Only when the person's profile shows it to the caller. */
  emailAddress?: string;
}

export interface JiraIssue {
  id: string;
  key: string;
  self?: string;
  fields: Record<string, unknown>;
}

async function call<T>(path: ReturnType<typeof route>, init?: { method?: string; body?: unknown }, okStatuses?: number[]): Promise<RestResult<T>> {
  const res = await sendWithRetry(
    () =>
      api.asUser().requestJira(path, {
        method: init?.method ?? 'GET',
        headers: { Accept: 'application/json', ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      }),
    { onRetry: (r) => console.warn(JSON.stringify({ event: 'rest.retry', product: 'jira', ...r })) },
  );
  return restResult<T>(res.status, await res.text(), okStatuses);
}

export const getMyself = () => call<JiraUser>(route`/rest/api/3/myself`);

export async function searchUsers(query: string, maxResults = 10): Promise<RestResult<JiraUser[]>> {
  const r = await call<JiraUser[]>(route`/rest/api/3/user/search?query=${query}&maxResults=${maxResults}`);
  if (!r.ok) return r;
  return { ...r, data: r.data.filter((u) => u.accountType === 'atlassian' && u.active) };
}

export const getIssue = (key: string, fields: string[]) => call<JiraIssue>(route`/rest/api/3/issue/${key}?fields=${fields.join(',')}`);

export const searchIssues = (jql: string, fields: string[], maxResults = 50, nextPageToken?: string) =>
  nextPageToken
    ? call<{ issues: JiraIssue[]; nextPageToken?: string }>(route`/rest/api/3/search/jql?jql=${jql}&fields=${fields.join(',')}&maxResults=${maxResults}&nextPageToken=${nextPageToken}`)
    : call<{ issues: JiraIssue[]; nextPageToken?: string }>(route`/rest/api/3/search/jql?jql=${jql}&fields=${fields.join(',')}&maxResults=${maxResults}`);

/** Scope: read:jira-work. Like searchIssues, with one issue property returned on each issue. */
export const searchWithProperty = (jql: string, fields: string[], property: string, maxResults = 50) =>
  call<{ issues: Array<JiraIssue & { properties?: Record<string, unknown> }>; nextPageToken?: string }>(
    route`/rest/api/3/search/jql?jql=${jql}&fields=${fields.join(',')}&maxResults=${maxResults}&properties=${property}`,
  );

/** Scope: read:jira-work. Projects the user can browse (the radar reads any of them). */
export const browsableProjects = () =>
  call<{ values: Array<JiraProject & { archived?: boolean }> }>(route`/rest/api/3/project/search?orderBy=${'name'}&maxResults=${50}`);

// ---- Handoff gathering (read-only, as the user) ----

/** Scope: read:jira-work. Estimated count; the JQL must be bounded (e.g. by assignee). */
export const approximateCount = (jql: string) => call<{ count: number }>(route`/rest/api/3/search/approximate-count`, { method: 'POST', body: { jql } });

/** Scope: read:jira-work. The newest comments on an item (when the search result held only some of them). */
export const getComments = (key: string, maxResults = 100) =>
  call<{ comments: unknown[]; total: number }>(route`/rest/api/3/issue/${key}/comment?maxResults=${maxResults}&orderBy=${'-created'}`);

/** Scope: read:jira-user. Up to 50 users by account id. Accounts Jira can't show (it answers null for them) are left out. */
export async function bulkUsers(accountIds: readonly string[]): Promise<RestResult<{ values: JiraUser[] }>> {
  const params = new URLSearchParams({ maxResults: String(Math.min(50, accountIds.length)) });
  for (const id of accountIds.slice(0, 50)) params.append('accountId', id);
  const r = await call<{ values: Array<JiraUser | null> }>(route`/rest/api/3/user/bulk?${params}`);
  return r.ok ? { ...r, data: { values: r.data.values.filter((u): u is JiraUser => Boolean(u)) } } : r;
}

/**
 * Current display names, read as the app: only for the weekly privacy job, which has no user and refreshes
 * names Baton already stores. Accounts Jira doesn't return are left out. Scope: read:jira-user.
 */
export async function currentNames(accountIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < accountIds.length; i += 50) {
    const params = new URLSearchParams({ maxResults: '50' });
    for (const id of accountIds.slice(i, i + 50)) params.append('accountId', id);
    const res = await sendWithRetry(() => api.asApp().requestJira(route`/rest/api/3/user/bulk?${params}`, { headers: { Accept: 'application/json' } }));
    const r = restResult<{ values: Array<JiraUser | null> }>(res.status, await res.text());
    if (!r.ok) throw new Error(`Couldn't read current names (${r.status}): ${r.error}`);
    for (const u of r.data.values) if (u?.displayName) out.set(u.accountId, u.displayName);
  }
  return out;
}

/** Write: approved UI flows only. */
export const assignIssue = (key: string, accountId: string | null) => call<null>(route`/rest/api/3/issue/${key}/assignee`, { method: 'PUT', body: { accountId } });

/** Write: approved UI flows only. `body` is an Atlassian Document Format document; `properties` are comment entity properties. */
export const addComment = (key: string, body: unknown, properties?: Array<{ key: string; value: unknown }>) =>
  call<{ id: string; self?: string }>(route`/rest/api/3/issue/${key}/comment`, { method: 'POST', body: { body, ...(properties ? { properties } : {}) } });

/** Write: approved UI flows only. */
/**
 * Edits a comment (write:jira-work; the user must be allowed to edit it). `notifyUsers=false` keeps a
 * link fix from emailing watchers; the spec doesn't restrict it to admins (unlike issue edits).
 */
export const updateComment = (key: string, id: string, body: unknown, notifyUsers: boolean) =>
  call<{ id: string }>(route`/rest/api/3/issue/${key}/comment/${id}?notifyUsers=${String(notifyUsers)}`, { method: 'PUT', body: { body } });

/**
 * The site's own address (`baseUrl`, e.g. https://example.atlassian.net). Needs no scope. Use this for
 * links people open: through Forge, the `self` links in API responses point at api.atlassian.com.
 */
export const serverInfo = () => call<{ baseUrl?: string }>(route`/rest/api/3/serverInfo`);

export const createIssue = (fields: Record<string, unknown>, properties?: Array<{ key: string; value: unknown }>) =>
  call<{ id: string; key: string; self?: string }>(route`/rest/api/3/issue`, { method: 'POST', body: { fields, ...(properties?.length ? { properties } : {}) } });

/** Write: approved UI flows only (the Handoff work item's description). Scope: write:jira-work. */
export const editIssue = (key: string, fields: Record<string, unknown>) => call<null>(route`/rest/api/3/issue/${key}`, { method: 'PUT', body: { fields } }, [200, 204]);

/** Scope: read:jira-work. 404 (no such property) → ok with null. */
export async function getIssueProperty<T>(key: string, property: string): Promise<RestResult<T | null>> {
  const r = await call<{ key: string; value: T }>(route`/rest/api/3/issue/${key}/properties/${property}`);
  if (!r.ok) return r.status === 404 ? { ok: true, status: 404, data: null } : r;
  return { ...r, data: r.data?.value ?? null };
}

/** Write: approved UI flows only. Issue properties are readable by anyone who can see the issue: ids only. Scope: write:jira-work. */
export const setIssueProperty = (key: string, property: string, value: unknown) => call<null>(route`/rest/api/3/issue/${key}/properties/${property}`, { method: 'PUT', body: value }, [200, 201, 204]);

/** Scope: read:jira-work. Projects the user can create work items in (first 50, by name). */
export const creatableProjects = () =>
  call<{ values: Array<JiraProject & { projectTypeKey?: string; archived?: boolean }> }>(route`/rest/api/3/project/search?action=${'create'}&orderBy=${'name'}&maxResults=${50}`);

// ---- Demo workspace (Setup tab, explicit user action) and diagnostics ----

export interface JiraProject {
  id: string;
  key: string;
  name: string;
  issueTypes?: Array<{ id: string; name: string; subtask?: boolean; hierarchyLevel?: number }>;
}

/** 404 → ok with null, so "doesn't exist" isn't an error. */
export async function getProject(keyOrId: string): Promise<RestResult<JiraProject | null>> {
  const r = await call<JiraProject>(route`/rest/api/3/project/${keyOrId}`);
  if (!r.ok && r.status === 404) return { ok: true, status: 404, data: null };
  return r;
}

/** Scope: write:project:jira. Needs the Administer Jira global permission. */
export const createProject = (body: { key: string; name: string; description: string; leadAccountId: string }) =>
  call<{ id: number; key: string }>(route`/rest/api/3/project`, {
    method: 'POST',
    body: { ...body, projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic', assigneeType: 'UNASSIGNED' },
  });

/** Scope: delete:project:jira. `enableUndo` puts the project in the Jira recycle bin (restorable). */
export const deleteProject = (id: string) => call<null>(route`/rest/api/3/project/${id}?enableUndo=${'true'}`, { method: 'DELETE' }, [200, 202, 204]);

export const createMetaFields = (projectId: string, issueTypeId: string) =>
  call<{ fields?: Array<Record<string, unknown>>; results?: Array<Record<string, unknown>> }>(route`/rest/api/3/issue/createmeta/${projectId}/issuetypes/${issueTypeId}?maxResults=${100}`);

/** Up to 50 issues per call. Partial failures come back as `errors[].failedElementNumber`. */
export const bulkCreateIssues = (issueUpdates: Array<{ fields: Record<string, unknown> }>) => call<unknown>(route`/rest/api/3/issue/bulk`, { method: 'POST', body: { issueUpdates } });

export const assignableUsers = (projectKey: string) => call<JiraUser[]>(route`/rest/api/3/user/assignable/search?project=${projectKey}&maxResults=${50}`);

/** `from` blocks `to` for a "Blocks" link. */
/**
 * Creates "fromKey <type.outward> toKey" (e.g. PHX-1 blocks PHX-2). The create body is the reverse of
 * how links read back: `inwardIssue` becomes the source. Observed on the demo site (Phase 3): sending
 * outwardIssue=from produced "to blocks from" on both issues.
 */
export const createIssueLink = (type: string, fromKey: string, toKey: string) =>
  call<null>(route`/rest/api/3/issueLink`, { method: 'POST', body: { type: { name: type }, inwardIssue: { key: fromKey }, outwardIssue: { key: toKey } } });

/** Write: demo workspace repair only (Setup tab, explicit click). Scope: write:jira-work. */
export const deleteIssueLink = (id: string) => call<null>(route`/rest/api/3/issueLink/${id}`, { method: 'DELETE' }, [200, 204]);

export const getTransitions = (key: string) =>
  call<{ transitions: Array<{ id: string; name?: string; to?: { name?: string; statusCategory?: { key?: string } } }> }>(route`/rest/api/3/issue/${key}/transitions`);

export const transitionIssue = (key: string, transitionId: string) => call<null>(route`/rest/api/3/issue/${key}/transitions`, { method: 'POST', body: { transition: { id: transitionId } } });

export async function hasGlobalPermission(permission: string): Promise<RestResult<boolean>> {
  const r = await call<{ permissions: Record<string, { havePermission?: boolean }> }>(route`/rest/api/3/mypermissions?permissions=${permission}`);
  if (!r.ok) return r;
  return { ...r, data: r.data.permissions?.[permission]?.havePermission === true };
}
