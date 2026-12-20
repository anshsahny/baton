// The ONE module that talks to the Teamwork Graph (CLAUDE.md). Always as the user: TWG has no
// asApp path, and the bridge is missing features (Phase 0), so the frontend never calls it.

import api from '@forge/api';
import type { GraphError, RawGraphResponse } from '../core/graphResponse';
import { createdBy, type RawNode } from '../core/normalise';
import { paginate, type PaginateResult } from '../core/paginate';
import { buildQueryText, operationName, queryVariables, type CuratedQuery } from './queries';

export interface RunOptions {
  pageSize?: number;
  maxPages?: number;
  timeBudgetMs?: number;
}

export interface QueryRun<TNode = unknown> extends PaginateResult<TNode> {
  queryId: string;
  operationName: string;
}

/** One raw call. The operation name lives in the query text; never pass a different one (Phase 0). */
export async function requestGraph(query: string, variables: Record<string, unknown> = {}): Promise<RawGraphResponse> {
  const res = await api.asUser().requestTeamworkGraph(query, variables);
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text.slice(0, 1000);
  }
  return { status: res.status, requestId: res.headers.get('atl-request-id'), retryAfter: res.headers.get('retry-after'), body };
}

export async function runCuratedQuery<TNode = unknown>(q: CuratedQuery, subjectId: string, opts: RunOptions = {}): Promise<QueryRun<TNode>> {
  const text = buildQueryText(q);
  const base = queryVariables(q, subjectId);
  const op = operationName(q);
  const result = await paginate<TNode>({
    fetchPage: ({ first, after }) => requestGraph(text, { ...base, first, after }),
    connectionField: q.field,
    pageSize: opts.pageSize,
    maxPages: opts.maxPages,
    timeBudgetMs: opts.timeBudgetMs,
    onRetry: ({ attempt, delayMs, requestId, reason }) => console.warn(JSON.stringify({ event: 'twg.retry', op, reason, attempt, delayMs, requestId })),
  });
  const nodes = q.createdBySubject ? (createdBy(result.nodes as RawNode[], subjectId) as TNode[]) : result.nodes;
  console.log(
    JSON.stringify({
      event: 'twg.query',
      op,
      ok: result.ok,
      nodes: nodes.length,
      ...(q.createdBySubject ? { notTheirs: result.nodes.length - nodes.length } : {}),
      pages: result.pages,
      hasMore: result.hasMore,
      unavailable: result.unavailable,
      retries: result.retries,
      ms: result.ms,
      requestIds: result.requestIds,
      error: result.error && {
        kind: result.error.kind,
        message: result.error.message.slice(0, 300),
        // Error shapes (path + classification), so new failure modes can be told apart in the logs.
        shapes: errorShapes(result.error.errors ?? []),
      },
    }),
  );
  return { ...result, nodes, queryId: q.id, operationName: op };
}

/** Distinct error shapes with counts; edge indexes are collapsed so one shape covers every edge. */
function errorShapes(errors: GraphError[]): Array<{ shape: string; n: number }> {
  const counts = new Map<string, number>();
  for (const e of errors) {
    const path = (e.path ?? []).map((p) => (typeof p === 'number' ? '#' : p)).join('.');
    const shape = [path || '(no path)', e.classification, e.code, e.statusCode].filter((x) => x !== undefined).join(' ');
    counts.set(shape, (counts.get(shape) ?? 0) + 1);
  }
  return [...counts].slice(0, 8).map(([shape, n]) => ({ shape, n }));
}
