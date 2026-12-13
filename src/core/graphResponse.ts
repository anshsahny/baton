// Classifies one raw Teamwork Graph HTTP response. Pure: no Forge imports.
//
// Rules (CLAUDE.md + Phase 0 findings):
// - Success only when HTTP 200, `data` is present AND `errors` is empty. A bad operation name
//   comes back as HTTP 200 with `data: null` and a DataFetchingException, so status alone lies.
// - Retry only on a matched rate-limit signal, plus ONE retry for the known intermittent
//   "In evaluation not implemented yet" error (Phase 3, approved by Ansh). Unknown errors
//   (including DataFetchingException) are not retryable. The read-path rate-limit error shape has not been observed yet (Phase 0:
//   no rate limits in ~250 calls), so the matcher is deliberately narrow.

export interface GraphError {
  message: string;
  classification?: string;
  code?: string;
  path?: Array<string | number>;
  /** extensions.statusCode / errorSource: set on errors from the services that load graph nodes. */
  statusCode?: number;
  errorSource?: string;
}

export interface RawGraphResponse {
  status: number;
  requestId?: string | null;
  /** Value of the Retry-After header, if any. */
  retryAfter?: string | null;
  body: unknown;
}

export type ClassifiedResponse =
  | { kind: 'ok'; data: Record<string, unknown> }
  | { kind: 'rate-limited'; errors: GraphError[]; retryAfterMs?: number }
  | { kind: 'error'; errors: GraphError[]; hasPartialData: boolean; data?: Record<string, unknown> };

const RATE_LIMIT_CODE = /RATE[_-]?LIMIT|THROTTL|TOO[_-]?MANY[_-]?REQUESTS/i;
const RATE_LIMIT_MESSAGE = /rate[ -]?limit|too many requests|throttl/i;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function toGraphErrors(raw: unknown): GraphError[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((e): GraphError => {
    const rec = isRecord(e) ? e : {};
    const ext = isRecord(rec.extensions) ? rec.extensions : {};
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    return {
      message: str(rec.message) ?? JSON.stringify(e).slice(0, 300),
      classification: str(ext.classification),
      code: str(ext.code) ?? str(ext.errorType) ?? str(ext.statusCode),
      path: Array.isArray(rec.path) ? (rec.path as Array<string | number>) : undefined,
      ...(typeof ext.statusCode === 'number' ? { statusCode: ext.statusCode } : {}),
      ...(str(ext.errorSource) ? { errorSource: str(ext.errorSource) } : {}),
    };
  });
}

/**
 * The intermittent server-side failure of curated queries with a `roles` filter (Phase 1, Phase 3):
 * OperationNotSupported "In evaluation not implemented yet", plus a null cypherQueryV2. The same
 * query succeeds on other runs, so one retry is worth it. Matched narrowly on both fields.
 */
export function isKnownTransientError(errors: readonly GraphError[]): boolean {
  return errors.some((e) => e.classification === 'OperationNotSupported' && /In evaluation not implemented yet/i.test(e.message));
}

export function isRateLimitError(e: GraphError): boolean {
  return RATE_LIMIT_CODE.test(e.classification ?? '') || RATE_LIMIT_CODE.test(e.code ?? '') || RATE_LIMIT_MESSAGE.test(e.message);
}

/** Retry-After is either delta-seconds or an HTTP date. Returns milliseconds, or undefined. */
export function parseRetryAfter(value: string | null | undefined, nowMs: number = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed) * 1000);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - nowMs);
}

/**
 * Phase 2 (observed, recorded in test/fixtures/twg/deleted-items.json): when the graph still links a
 * user to an item that was deleted (or that they can no longer see), loading that node fails. The
 * response keeps `data`: the item's edge is null (edges are nullable in the schema) and `pageInfo`
 * is intact. Two kinds of error come with it:
 * - NullValueInNonNullableField with `path: [field, 'edges', i, 'node']`, one per dropped edge;
 * - the loader's own error, e.g. `path: ['jira_issuesByIds']`, DataFetchingException, errorSource
 *   UNDERLYING_SERVICE, errorType ISSUE_UNAVAILABLE, statusCode 404, empty message.
 * Returns the dropped edge indexes when every error is one of those (and at least one edge was
 * dropped), so the page can be used without those items; otherwise null (a real failure).
 */
export function edgeScopedErrors(errors: readonly GraphError[], connectionField: string): number[] | null {
  if (!errors.length) return null;
  const edges = new Set<number>();
  for (const e of errors) {
    if (isRateLimitError(e)) return null;
    const p = e.path;
    if (p && p[0] === connectionField && p[1] === 'edges' && typeof p[2] === 'number') edges.add(p[2]);
    else if (!isUnavailableItemError(e, connectionField)) return null;
  }
  return edges.size ? [...edges].sort((a, b) => a - b) : null;
}

/** A node loader reporting that one item is gone or hidden (not the query itself failing). */
export function isUnavailableItemError(e: GraphError, connectionField: string): boolean {
  const p = e.path;
  if (!p || p.length !== 1 || p[0] === connectionField) return false;
  if (e.classification !== 'DataFetchingException') return false;
  return [403, 404, 410].includes(e.statusCode ?? 0) || /UNAVAILABLE|NOT_FOUND|DELETED/i.test(e.code ?? '');
}

export function classifyGraphResponse(res: RawGraphResponse, nowMs?: number): ClassifiedResponse {
  const body = isRecord(res.body) ? res.body : {};
  const errors = toGraphErrors(body.errors);
  const data = isRecord(body.data) ? body.data : null;
  const retryAfterMs = parseRetryAfter(res.retryAfter, nowMs);

  const rateLimited = res.status === 429 || (res.status === 503 && retryAfterMs !== undefined) || errors.some(isRateLimitError);
  if (rateLimited) {
    return { kind: 'rate-limited', errors: errors.length ? errors : [{ message: `HTTP ${res.status}` }], retryAfterMs };
  }
  if (res.status === 200 && data !== null && errors.length === 0) {
    return { kind: 'ok', data };
  }
  if (errors.length === 0) {
    const reason = !isRecord(res.body) ? 'response body is not a JSON object' : data === null ? 'no data in response' : 'unexpected response';
    errors.push({ message: `HTTP ${res.status}: ${reason}` });
  }
  return { kind: 'error', errors, hasPartialData: data !== null, ...(data ? { data } : {}) };
}
