// Jira REST as the signed-in user. Scopes (verified with the Forge MCP get-api-required-scopes tool):
// read:jira-user (myself, user search), read:jira-work (issue, JQL), write:jira-work (assign,
// comment, create). Writes are only called from UI flows after explicit approval (CLAUDE.md).

import api, { route } from '@forge/api';
import { restResult, type RestResult } from '../core/rest';

export interface JiraUser {
  accountId: string;
  accountType: string;
  displayName: string;
  active: boolean;
}

export interface JiraIssue {
  id: string;
  key: string;
  fields: Record<string, unknown>;
}

async function call<T>(path: ReturnType<typeof route>, init?: { method?: string; body?: unknown }, okStatuses?: number[]): Promise<RestResult<T>> {
  const res = await api.asUser().requestJira(path, {
    method: init?.method ?? 'GET',
    headers: { Accept: 'application/json', ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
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

/** Write: approved UI flows only. */
export const assignIssue = (key: string, accountId: string | null) => call<null>(route`/rest/api/3/issue/${key}/assignee`, { method: 'PUT', body: { accountId } });

/** Write: approved UI flows only. `body` is an Atlassian Document Format document. */
export const addComment = (key: string, body: unknown) => call<{ id: string }>(route`/rest/api/3/issue/${key}/comment`, { method: 'POST', body: { body } });

/** Write: approved UI flows only. */
export const createIssue = (fields: Record<string, unknown>) => call<{ id: string; key: string }>(route`/rest/api/3/issue`, { method: 'POST', body: { fields } });
