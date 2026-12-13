// Confluence REST (v2) as the signed-in user. Scopes: read:space:confluence, read:page:confluence,
// write:page:confluence. Only works once Baton is connected to Confluence (app.compatibility,
// Spike D); check access first and fall back to a Jira-hosted pack when it isn't.

import api, { route } from '@forge/api';
import { confluenceAccess, restResult, type ConfluenceAccess, type RestResult } from '../core/rest';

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
  body?: { storage?: { value: string } };
  _links?: { webui?: string };
}

async function call<T>(path: ReturnType<typeof route>, init?: { method?: string; body?: unknown }): Promise<RestResult<T> & { rawText: string }> {
  const res = await api.asUser().requestConfluence(path, {
    method: init?.method ?? 'GET',
    headers: { Accept: 'application/json', ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  return { ...restResult<T>(res.status, text), rawText: text.slice(0, 300) };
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

export const getPage = (id: string) => call<ConfluencePageBody>(route`/wiki/api/v2/pages/${id}?body-format=${'storage'}`);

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
