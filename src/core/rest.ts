// Pure helpers for Atlassian REST responses. No Forge imports.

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
    const body = JSON.parse(text) as { message?: string; errorMessages?: string[]; errors?: Record<string, string> };
    message = body.message ?? body.errorMessages?.join('; ') ?? (body.errors ? Object.values(body.errors).join('; ') : message);
  } catch {
    /* keep raw text */
  }
  return { ok: false, status, error: message || `HTTP ${status}` };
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
