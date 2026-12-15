// Runs the pure pipeline over responses recorded from the demo site (scrubbed, with a
// tool removed in Phase 9: see the phase-8 tag), so classification and normalisation are tested on real shapes.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyGraphResponse } from '../src/core/graphResponse';
import { normaliseAll, type RawNode } from '../src/core/normalise';
import { paginate } from '../src/core/paginate';
import { SELECTIONS } from '../src/core/selections';
import { PERSON_QUERIES } from '../src/graph/queries';
import { replay, twgFixture } from './helpers';

const DIR = join(__dirname, 'fixtures', 'twg', 'recorded');
const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));
const queryOf = (file: string) => PERSON_QUERIES.find((q) => `${q.id}.json` === file);

describe('recorded responses', () => {
  it('cover at least six person queries', () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
  });

  it.each(files)('%s classifies as ok and normalises every node it selects', (file) => {
    const q = queryOf(file);
    expect(q, `${file} matches no person query`).toBeDefined();
    const res = twgFixture(join('recorded', file));
    const c = classifyGraphResponse(res);
    expect(c.kind).toBe('ok');
    if (c.kind !== 'ok') return;
    const conn = c.data[q!.field] as { edges: Array<{ node: RawNode }> };
    const nodes = conn.edges.map((e) => e.node);
    const { items, skipped } = normaliseAll([{ queryId: q!.id, relationship: q!.relationship, nodes }]);
    for (const t of Object.keys(skipped)) expect(SELECTIONS[t], `${file}: selected ${t} but could not normalise it`).toBeUndefined();
    for (const item of items) {
      expect(item.id).toMatch(/^ari:cloud:/);
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.sources).toEqual([q!.id]);
    }
  });

  it('contain no personal data or site identifiers', () => {
    for (const file of files) {
      const text = readFileSync(join(DIR, file), 'utf8');
      expect(text, file).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      for (const host of text.match(/[a-z0-9-]+\.atlassian\.net/g) ?? []) expect(host, file).toBe('example.atlassian.net');
      expect(text, file).not.toMatch(/ari:cloud:[a-z-]+:[0-9a-f]{8}-[0-9a-f]{4}-/);
      expect(text, file).not.toMatch(/\/o\/[0-9a-f]{8}-/);
      for (const id of text.match(/ari:cloud:identity::user\/[^"]+/g) ?? []) expect(id, file).toMatch(/user\/account-\d+$/);
    }
  });

  it('a real server-side failure is an error, and not retried', async () => {
    // Unlike a bad operation name (data: null), this comes back as data: { field: null } plus
    // OperationNotSupported and NullValueInNonNullableField errors.
    const res = twgFixture('error-in-evaluation.json');
    const c = classifyGraphResponse(res);
    expect(c).toMatchObject({ kind: 'error', hasPartialData: true });
    if (c.kind === 'error') expect(c.errors[0].classification).toBe('OperationNotSupported');
    // Known intermittent: retried once (Phase 3), then reported.
    const { fetchPage, calls } = replay([res]);
    const r = await paginate({ fetchPage, connectionField: 'atlassianUserWorkItems', sleep: async () => {} });
    expect(r.error?.kind).toBe('graphql-error');
    expect(r.error?.message).toMatch(/not implemented/);
    expect(calls).toHaveLength(2);
    expect(r.retries).toBe(1);
  });

  it('succeeds when the retry of the known intermittent error works', async () => {
    const reasons: string[] = [];
    const { fetchPage, calls } = replay([twgFixture('error-in-evaluation.json'), twgFixture('assigned-page2.json')]);
    const r = await paginate({ fetchPage, connectionField: 'atlassianUserAssignedJiraWorkItems', sleep: async () => {}, onRetry: (i) => reasons.push(i.reason) });
    expect(r).toMatchObject({ ok: true, retries: 1 });
    expect(calls).toHaveLength(2);
    expect(reasons).toEqual(['transient']);
  });

  it('does not retry other errors', async () => {
    const { fetchPage, calls } = replay([twgFixture('error-operation-name.json')]);
    const r = await paginate({ fetchPage, connectionField: 'atlassianUserAssignedJiraWorkItems', sleep: async () => {} });
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('a real page with more results asks for the next cursor', async () => {
    const page = twgFixture(join('recorded', 'userTeams.json'));
    const { fetchPage, calls } = replay([page]);
    const r = await paginate({ fetchPage, connectionField: 'atlassianUserInTeams', pageSize: 5, maxPages: 1 });
    expect(r).toMatchObject({ ok: true, hasMore: true, pages: 1 });
    expect(r.nodes).toHaveLength(5);
    expect(calls).toEqual([{ first: 5, after: null }]);
  });
});
