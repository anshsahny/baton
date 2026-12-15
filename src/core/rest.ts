// Pure helpers for Atlassian REST responses. No Forge imports.

import { parseRetryAfter } from './graphResponse';
import { DEFAULT_RETRY_POLICY, retryDelayMs } from './retry';

export type RestResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string };

export function restResult<T>(status: number, text: string, okStatuses: readonly number[] = [200, 201, 204]): RestResult<T> {
  if (okStatuses.includes(status)) {
    if (!text) return { ok: true, status, data: null as T };
    try {
      return { ok: true, status, data: JSON.parse(text) as T };
    } catch {
      return { ok: false, status, error: 'response is not JSON' };
    }
  }
  let message = text.slice(0, 300);
  try {
    // Jira sends `errorMessages: []` next to field `errors`, so collect both. Confluence v2 uses `errors: [{title}]`.
    const body = JSON.parse(text) as { message?: string; errorMessages?: string[]; errors?: Record<string, string> | Array<{ title?: string; detail?: string }> };
    const fieldErrors = Array.isArray(body.errors) ? body.errors.map((e) => e.title ?? e.detail ?? '') : Object.entries(body.errors ?? {}).map(([k, v]) => `${k}: ${v}`);
    const parts = [body.message ?? '', ...(body.errorMessages ?? []), ...fieldErrors].filter(Boolean);
    if (parts.length) message = parts.join('; ');
  } catch {
    /* keep raw text */
  }
  return { ok: false, status, error: message || `HTTP ${status}` };
}

interface HttpReply {
  status: number;
  headers?: { get(name: string): string | null };
}

export interface RetryHooks {
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onRetry?: (info: { attempt: number; delayMs: number }) => void;
}

/**
 * Sends a request again when the product answers 429. It refused the request before doing anything, so this
 * is safe for writes too. Waits at least as long as Retry-After says, or gives up (and returns the 429) when
 * that is longer than a resolver can wait. No other status is ever retried.
 */
export async function sendWithRetry<T extends HttpReply>(send: () => Promise<T>, hooks: RetryHooks = {}): Promise<T> {
  const sleep = hooks.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    const res = await send();
    if (res.status !== 429) return res;
    const delayMs = retryDelayMs(attempt, { ...DEFAULT_RETRY_POLICY, maxRetries: 2 }, hooks.random ?? Math.random, parseRetryAfter(res.headers?.get('retry-after')));
    if (delayMs === null) return res;
    hooks.onRetry?.({ attempt, delayMs });
    await sleep(delayMs);
  }
}

export type ConfluenceAccess = 'ok' | 'not-connected' | 'forbidden' | 'error';

/**
 * Spike D: a Jira-only installation gets `403 {"message":"The app is not installed on this instance"}`
 * from every Confluence call. That means "connect Baton to Confluence", not "no permission".
 */
export function confluenceAccess(status: number, text: string): ConfluenceAccess {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 403 && /not installed/i.test(text)) return 'not-connected';
  if (status === 401 || status === 403) return 'forbidden';
  return 'error';
}
