import { describe, expect, it } from 'vitest';
import { clampPageSize, paginate } from '../src/core/paginate';
import { DEFAULT_RETRY_POLICY, retryDelayMs } from '../src/core/retry';
import { rateLimited, replay, twgFixture } from './helpers';

const FIELD = 'atlassianUserAssignedJiraWorkItems';
const noSleep = async () => {};

describe('paginate', () => {
  it('follows endCursor until hasNextPage is false', async () => {
    const { fetchPage, calls } = replay([twgFixture('assigned-page1.json'), twgFixture('assigned-page2.json')]);
    const r = await paginate({ fetchPage, connectionField: FIELD, maxPages: 10 });
    expect(r.ok).toBe(true);
    expect(r.hasMore).toBe(false);
    expect(r.pages).toBe(2);
    expect(r.nodes).toHaveLength(3);
    expect(calls).toEqual([
      { first: 25, after: null },
      { first: 25, after: 'cursor-1' },
    ]);
    expect(r.requestIds).toEqual(['req-assigned-1', 'req-assigned-2']);
  });

  it('stops at maxPages and reports that more data exists', async () => {
    const { fetchPage } = replay([twgFixture('assigned-page1.json')]);
    const r = await paginate({ fetchPage, connectionField: FIELD, maxPages: 1 });
    expect(r).toMatchObject({ ok: true, hasMore: true, pages: 1 });
  });

  it('never asks for more than 25 per page', async () => {
    expect(clampPageSize(100)).toBe(25);
    expect(clampPageSize(0)).toBe(1);
    expect(clampPageSize(undefined)).toBe(25);
    const { fetchPage, calls } = replay([twgFixture('assigned-page2.json')]);
    await paginate({ fetchPage, connectionField: FIELD, pageSize: 50 });
    expect(calls[0].first).toBe(25);
  });

  it('fails on an error-as-200 page but keeps the nodes it already had', async () => {
    const { fetchPage } = replay([twgFixture('assigned-page1.json'), twgFixture('error-operation-name.json')]);
    const r = await paginate({ fetchPage, connectionField: FIELD, maxPages: 5 });
    expect(r.ok).toBe(false);
    expect(r.error?.kind).toBe('graphql-error');
    expect(r.error?.message).toMatch(/operation name/);
    expect(r.nodes).toHaveLength(2);
    expect(r.retries).toBe(0);
  });

  it('retries a rate-limited page with backoff, then succeeds', async () => {
    const { fetchPage, calls } = replay([rateLimited(), rateLimited('1'), twgFixture('assigned-page2.json')]);
    const waits: number[] = [];
    const r = await paginate({ fetchPage, connectionField: FIELD, sleep: async (ms) => void waits.push(ms), random: () => 0.5 });
    expect(r.ok).toBe(true);
    expect(r.retries).toBe(2);
    expect(calls).toHaveLength(3);
    expect(waits[0]).toBe(500); // 500 × 2^0 × 1.0
    expect(waits[1]).toBe(1000); // max(500 × 2^1 × 1.0, Retry-After 1 s)
  });

  it('gives up after the retry budget and reports rate-limited', async () => {
    const { fetchPage, calls } = replay([rateLimited()]);
    const r = await paginate({ fetchPage, connectionField: FIELD, sleep: noSleep, random: () => 0.5 });
    expect(r.ok).toBe(false);
    expect(r.error?.kind).toBe('rate-limited');
    expect(calls).toHaveLength(DEFAULT_RETRY_POLICY.maxRetries + 1);
  });

  it('does not retry when Retry-After exceeds the cap', async () => {
    const { fetchPage, calls } = replay([rateLimited('60')]);
    const r = await paginate({ fetchPage, connectionField: FIELD, sleep: noSleep });
    expect(r.error?.kind).toBe('rate-limited');
    expect(calls).toHaveLength(1);
  });

  it('drops deleted items the graph still links to and keeps the rest of the page (recorded)', async () => {
    const { fetchPage, calls } = replay([twgFixture('deleted-items.json'), twgFixture('assigned-page2.json')]);
    const r = await paginate<{ wi_key: string }>({ fetchPage, connectionField: 'atlassianUserReportedJiraWorkItems', maxPages: 1 });
    expect(r).toMatchObject({ ok: true, unavailable: 2, pages: 1, hasMore: true });
    expect(r.nodes.map((n) => n.wi_key)).toEqual(['PLAT-33510', 'PLAT-33511', 'PLAT-33512']);
    expect(calls).toHaveLength(1);
  });

  it('still fails when any error is not about a single unavailable item', async () => {
    const base = twgFixture('deleted-items.json');
    const body = base.body as { errors: Array<Record<string, unknown>> };
    const field = 'atlassianUserReportedJiraWorkItems';
    const variants = [
      [{ message: 'boom', path: [field] }],
      [{ message: 'boom' }],
      [{ message: '', path: ['jira_issuesByIds'], extensions: { classification: 'DataFetchingException', statusCode: 500, errorType: 'INTERNAL' } }],
    ];
    for (const extra of variants) {
      const res = { ...base, body: { ...body, errors: [...body.errors, ...extra] } };
      const r = await paginate({ fetchPage: replay([res]).fetchPage, connectionField: field });
      expect(r).toMatchObject({ ok: false, error: { kind: 'graphql-error' } });
    }
    // Loader errors with no dropped edge are not enough on their own.
    const loaderOnly = { ...base, body: { ...body, errors: body.errors.filter((e) => (e.path as unknown[])[0] === 'jira_issuesByIds') } };
    expect((await paginate({ fetchPage: replay([loaderOnly]).fetchPage, connectionField: field })).ok).toBe(false);
  });

  it('does not retry ordinary GraphQL errors', async () => {
    const { fetchPage, calls } = replay([twgFixture('error-first-too-large.json')]);
    const r = await paginate({ fetchPage, connectionField: FIELD, sleep: noSleep });
    expect(r.error?.kind).toBe('graphql-error');
    expect(calls).toHaveLength(1);
  });

  it('rejects a repeated cursor instead of looping forever', async () => {
    const page = twgFixture('assigned-page1.json');
    const { fetchPage } = replay([page, page]);
    const r = await paginate({ fetchPage, connectionField: FIELD, maxPages: 10 });
    expect(r.error?.kind).toBe('invalid-response');
  });

  it('reports a missing connection as an invalid response', async () => {
    const { fetchPage } = replay([{ status: 200, body: { data: { somethingElse: {} } } }]);
    const r = await paginate({ fetchPage, connectionField: FIELD });
    expect(r.error?.kind).toBe('invalid-response');
  });

  it('turns a thrown fetch into an exception result', async () => {
    const r = await paginate({ fetchPage: async () => Promise.reject(new Error('socket hang up')), connectionField: FIELD });
    expect(r.error).toMatchObject({ kind: 'exception', message: 'socket hang up' });
  });

  it('stops starting pages once the time budget is spent', async () => {
    let t = 0;
    const { fetchPage, calls } = replay([twgFixture('assigned-page1.json'), twgFixture('assigned-page2.json')]);
    const r = await paginate({
      fetchPage: async (req) => {
        t += 600;
        return fetchPage(req);
      },
      connectionField: FIELD,
      maxPages: 10,
      timeBudgetMs: 500,
      now: () => t,
    });
    expect(calls).toHaveLength(1);
    expect(r).toMatchObject({ ok: true, hasMore: true });
  });
});

describe('retryDelayMs', () => {
  it('grows exponentially within jitter bounds and respects the cap', () => {
    const p = DEFAULT_RETRY_POLICY;
    expect(retryDelayMs(0, p, () => 0)).toBe(350);
    expect(retryDelayMs(0, p, () => 1)).toBe(650);
    expect(retryDelayMs(2, p, () => 0.5)).toBe(2000);
    expect(retryDelayMs(p.maxRetries, p, () => 0.5)).toBeNull();
  });

  it('never waits less than Retry-After, and gives up when it is too long', () => {
    const p = DEFAULT_RETRY_POLICY;
    expect(retryDelayMs(0, p, () => 0, 3000)).toBe(3000);
    expect(retryDelayMs(0, p, () => 0, p.maxDelayMs + 1)).toBeNull();
  });
});
