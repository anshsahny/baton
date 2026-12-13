// Cursor pagination over a curated Teamwork Graph connection. Pure: the page fetcher is injected.

import { classifyGraphResponse, edgeScopedErrors, type ClassifiedResponse, type GraphError, type RawGraphResponse, isKnownTransientError } from './graphResponse';
import { DEFAULT_RETRY_POLICY, retryDelayMs, type RetryPolicy } from './retry';

/** Curated queries reject `first` > 25 (Phase 0). */
export const MAX_PAGE_SIZE = 25;

export interface PageRequest {
  first: number;
  after: string | null;
}

export type PaginateErrorKind = 'graphql-error' | 'rate-limited' | 'invalid-response' | 'exception';

export interface PaginateResult<TNode = unknown> {
  /** True when every fetched page succeeded. Partial nodes are kept either way. */
  ok: boolean;
  nodes: TNode[];
  pages: number;
  /** More data exists but we stopped (page cap or time budget). */
  hasMore: boolean;
  /** Items the graph still links to but couldn't load (deleted, or no longer visible to the user); dropped. */
  unavailable: number;
  retries: number;
  requestIds: string[];
  ms: number;
  error?: { kind: PaginateErrorKind; message: string; errors?: GraphError[] };
}

export interface PaginateOptions {
  fetchPage: (req: PageRequest) => Promise<RawGraphResponse>;
  /** The curated field name under `data`, e.g. `atlassianUserAssignedJiraWorkItems`. */
  connectionField: string;
  pageSize?: number;
  maxPages?: number;
  /** Don't start a request (or a retry wait) after this many ms. */
  timeBudgetMs?: number;
  retryPolicy?: RetryPolicy;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
  onRetry?: (info: { attempt: number; delayMs: number; requestId?: string | null; reason: 'rate-limited' | 'transient' }) => void;
}

export function clampPageSize(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return MAX_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(n)));
}

interface Connection {
  edges: Array<{ node?: unknown } | null>;
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
}

function asConnection(value: unknown): Connection | null {
  if (typeof value !== 'object' || value === null) return null;
  const edges = (value as { edges?: unknown }).edges;
  if (!Array.isArray(edges)) return null;
  return value as Connection;
}

export const TRANSIENT_MAX_RETRIES = 1;
export const TRANSIENT_DELAY_MS = 500;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function paginate<TNode = unknown>(opts: PaginateOptions): Promise<PaginateResult<TNode>> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? defaultSleep;
  const random = opts.random ?? Math.random;
  const policy = opts.retryPolicy ?? DEFAULT_RETRY_POLICY;
  const first = clampPageSize(opts.pageSize);
  const maxPages = Math.max(1, opts.maxPages ?? 4);
  const started = now();
  const overBudget = (extraMs = 0) => opts.timeBudgetMs !== undefined && now() - started + extraMs >= opts.timeBudgetMs;

  const nodes: TNode[] = [];
  const requestIds: string[] = [];
  const seenCursors = new Set<string>();
  let pages = 0;
  let retries = 0;
  let transientRetries = 0;
  let unavailable = 0;
  let after: string | null = null;

  const finish = (ok: boolean, hasMore: boolean, error?: PaginateResult['error']): PaginateResult<TNode> => ({
    ok,
    nodes,
    pages,
    hasMore,
    unavailable,
    retries,
    requestIds,
    ms: now() - started,
    ...(error ? { error } : {}),
  });
  const summarise = (errors: GraphError[]) => errors.map((e) => e.message).join('; ').slice(0, 500);

  while (pages < maxPages) {
    if (pages > 0 && overBudget()) return finish(true, true);

    let classified: ClassifiedResponse;
    for (let attempt = 0; ; attempt++) {
      let res: RawGraphResponse;
      try {
        res = await opts.fetchPage({ first, after });
      } catch (e) {
        return finish(false, false, { kind: 'exception', message: String((e as Error)?.message ?? e).slice(0, 500) });
      }
      if (res.requestId) requestIds.push(res.requestId);
      classified = classifyGraphResponse(res, now());
      // One retry per run for the known intermittent server error (graphResponse.ts).
      if (classified.kind === 'error' && transientRetries < TRANSIENT_MAX_RETRIES && isKnownTransientError(classified.errors) && !overBudget(TRANSIENT_DELAY_MS)) {
        transientRetries++;
        retries++;
        opts.onRetry?.({ attempt, delayMs: TRANSIENT_DELAY_MS, requestId: res.requestId, reason: 'transient' });
        await sleep(TRANSIENT_DELAY_MS);
        continue;
      }
      if (classified.kind !== 'rate-limited') break;

      const delayMs = retryDelayMs(attempt, policy, random, classified.retryAfterMs);
      if (delayMs === null || overBudget(delayMs)) {
        return finish(false, false, { kind: 'rate-limited', message: summarise(classified.errors), errors: classified.errors });
      }
      retries++;
      opts.onRetry?.({ attempt, delayMs, requestId: res.requestId, reason: 'rate-limited' });
      await sleep(delayMs);
    }

    // Errors confined to single edges (deleted or hidden items) don't fail the page: those edges are dropped.
    const badEdges = classified.kind === 'error' && classified.data ? edgeScopedErrors(classified.errors, opts.connectionField) : null;
    if (classified.kind === 'error' && !badEdges) {
      return finish(false, false, { kind: 'graphql-error', message: summarise(classified.errors), errors: classified.errors });
    }
    const data = classified.kind === 'ok' ? classified.data : classified.kind === 'error' ? classified.data : undefined;
    const connection = asConnection(data?.[opts.connectionField]);
    if (!connection) {
      return finish(false, false, { kind: 'invalid-response', message: `response has no "${opts.connectionField}" connection with edges` });
    }
    const skip = new Set(badEdges ?? []);
    unavailable += skip.size;
    connection.edges.forEach((edge, i) => {
      if (!skip.has(i) && edge && edge.node !== null && edge.node !== undefined) nodes.push(edge.node as TNode);
    });
    pages++;

    const hasNextPage = connection.pageInfo?.hasNextPage === true;
    if (!hasNextPage) return finish(true, false);
    const cursor = connection.pageInfo?.endCursor;
    if (!cursor || seenCursors.has(cursor)) {
      return finish(false, false, { kind: 'invalid-response', message: 'hasNextPage is true but there is no new endCursor' });
    }
    seenCursors.add(cursor);
    after = cursor;
  }
  return finish(true, true);
}
