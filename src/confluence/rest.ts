// Confluence REST (v2) as the signed-in user. Scopes: read:space:confluence, read:page:confluence,
// write:page:confluence. Only works once Baton is connected to Confluence (app.compatibility,
// Spike D); check access first and fall back to a Jira-hosted pack when it isn't.

import api, { route } from '@forge/api';
import { confluenceAccess, restResult, sendWithRetry, type ConfluenceAccess, type RestResult } from '../core/rest';

export interface ConfluenceSpace {
  id: string;
  key: string;
  name: string;
  type: string;
  status: string;
}

export interface ConfluencePageBody {
  id: string;
  title: string;
  spaceId: string;
  authorId?: string;
  ownerId?: string | null;
  createdAt?: string;
  body?: { storage?: { value: string } };
  version?: { number?: number };
  _links?: { webui?: string; base?: string };
}

async function call<T>(path: ReturnType<typeof route>, init?: { method?: string; body?: unknown }, okStatuses?: number[]): Promise<RestResult<T> & { rawText: string }> {
  const res = await sendWithRetry(
    () =>
      api.asUser().requestConfluence(path, {
        method: init?.method ?? 'GET',
        headers: { Accept: 'application/json', ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      }),
    { onRetry: (r) => console.warn(JSON.stringify({ event: 'rest.retry', product: 'confluence', ...r })) },
  );
  const text = await res.text();
  return { ...restResult<T>(res.status, text, okStatuses), rawText: text.slice(0, 300) };
}

export async function checkConfluenceAccess(): Promise<{ access: ConfluenceAccess; status: number; message?: string }> {
  try {
    const r = await call<unknown>(route`/wiki/api/v2/spaces?limit=${1}`);
    return { access: confluenceAccess(r.status, r.rawText), status: r.status, ...(r.ok ? {} : { message: r.error }) };
  } catch (e) {
    return { access: 'error', status: 0, message: String((e as Error)?.message ?? e) };
  }
}

export const listSpaces = (limit = 25) => call<{ results: ConfluenceSpace[] }>(route`/wiki/api/v2/spaces?limit=${limit}`);

/** Scope: read:page:confluence. Who edited a page, newest first (fallback for graph page contributors). */
export const pageVersions = (id: string, limit = 50) =>
  call<{ results: Array<{ number: number; authorId?: string; createdAt?: string }> }>(route`/wiki/api/v2/pages/${id}/versions?limit=${limit}&sort=${'-modified-date'}`);

export const getPage = (id: string) => call<ConfluencePageBody>(route`/wiki/api/v2/pages/${id}?body-format=${'storage'}`);

export const getSpaceByKey = async (key: string) => {
  const r = await call<{ results: Array<ConfluenceSpace & { homepageId?: string }> }>(route`/wiki/api/v2/spaces?keys=${key}`);
  return r.ok ? { ...r, data: r.data.results[0] ?? null } : r;
};

export const getSpace = (id: string) => call<ConfluenceSpace & { homepageId?: string }>(route`/wiki/api/v2/spaces/${id}`);

/** Scope: write:space:confluence. Needs the "create spaces" permission. */
export const createSpace = (args: { key: string; name: string; description: string }) =>
  call<ConfluenceSpace & { homepageId?: string }>(route`/wiki/api/v2/spaces`, {
    method: 'POST',
    body: { key: args.key, name: args.name, description: { value: args.description, representation: 'plain' } },
  });

export interface ConfluencePageInfo {
  id: string | number;
  title: string;
  status?: string;
  authorId?: string;
  ownerId?: string | null;
  version?: { number?: number; createdAt?: string; authorId?: string };
  _links?: { webui?: string };
}

/** Scope: read:page:confluence. The most recently edited current pages in a space, with their latest version. */
export const recentSpacePages = (spaceId: string, limit: number) =>
  call<{ results: ConfluencePageInfo[]; _links?: { next?: string; base?: string } }>(
    route`/wiki/api/v2/spaces/${spaceId}/pages?limit=${limit}&sort=${'-modified-date'}&status=${'current'}`,
  );

/** Pages in a space (first 250; the demo space has 9). */
export const listSpacePages = async (spaceId: string) => {
  const r = await call<{ results: Array<{ id: string | number; title: string }> }>(route`/wiki/api/v2/spaces/${spaceId}/pages?limit=${250}`);
  return r.ok ? { ...r, data: r.data.results.map((p) => ({ id: String(p.id), title: p.title })) } : r;
};

export const listSpacePageIds = async (spaceId: string) => {
  const r = await listSpacePages(spaceId);
  return r.ok ? { ...r, data: r.data.map((p) => p.id) } : r;
};

export const spaceOperations = (spaceId: string) => call<{ operations: Array<{ operation: string; targetType: string }> }>(route`/wiki/api/v2/spaces/${spaceId}/operations`);

/**
 * Scopes: delete:space:confluence, read:content.metadata:confluence. PERMANENT: the v1 API skips the
 * trash and runs as a long task. Only called after spaceSafeToDelete() and explicit confirmation.
 */
export const deleteSpacePermanently = (key: string) => call<unknown>(route`/wiki/rest/api/space/${key}`, { method: 'DELETE' }, [200, 202, 204]);

/** Write: approved UI flows only. Scope: write:page:confluence. `version` is the page's next version number. */
export const updatePage = (args: { id: string; title: string; storageHtml: string; version: number }) =>
  call<ConfluencePageBody>(route`/wiki/api/v2/pages/${args.id}`, {
    method: 'PUT',
    body: { id: args.id, status: 'current', title: args.title, body: { representation: 'storage', value: args.storageHtml }, version: { number: args.version, message: 'Updated by Baton' } },
  });

/** Scope: read:page:confluence. Pages in a space with exactly this title, with their storage body. */
export const pagesByTitle = (spaceId: string, title: string) =>
  call<{ results: ConfluencePageBody[] }>(route`/wiki/api/v2/spaces/${spaceId}/pages?title=${title}&body-format=${'storage'}&limit=${5}`);

/** Write: approved UI flows only. */
export const createPage = (args: { spaceId: string; title: string; storageHtml: string; parentId?: string }) =>
  call<ConfluencePageBody>(route`/wiki/api/v2/pages`, {
    method: 'POST',
    body: {
      spaceId: args.spaceId,
      status: 'current',
      title: args.title,
      ...(args.parentId ? { parentId: args.parentId } : {}),
      body: { representation: 'storage', value: args.storageHtml },
    },
  });
