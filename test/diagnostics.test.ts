import { describe, expect, it } from 'vitest';
import { confluenceCheck, graphCheck, indexingCheck, jiraAdminCheck, llmCheck, overall, rovoCheck, scopesCheck, worst, type QueryOutcome } from '../src/core/diagnostics';
import { newSeedState } from '../src/core/seedPlan';
import { PERSON_QUERIES, requiredScopes } from '../src/graph/queries';
import { DECLARED_GRAPH_SCOPES } from '../src/graph/scopes';

const q = (o: Partial<QueryOutcome>): QueryOutcome => ({ label: 'Q', ok: true, count: 0, hasMore: false, diagnosis: 'empty', missingScopes: [], ...o });

describe('diagnostics', () => {
  it('ranks statuses', () => {
    expect(worst(['ok', 'info', 'pending'])).toBe('pending');
    expect(worst(['ok', 'fail', 'warn'])).toBe('fail');
    expect(worst([])).toBe('ok');
    expect(overall([llmCheck({ ok: true, model: 'm', ms: 5 }), rovoCheck('DEVELOPMENT')])).toEqual({ status: 'info', counts: { ok: 1, warn: 0, fail: 0, pending: 0, info: 1 } });
  });

  it('passes the static scope check for the shipped queries and names missing ones', () => {
    const required = PERSON_QUERIES.flatMap((pq) => requiredScopes(pq).scopes);
    expect(scopesCheck(required, DECLARED_GRAPH_SCOPES).status).toBe('ok');
    const bad = scopesCheck(['read:graph:a', 'read:graph:b'], ['read:graph:a']);
    expect(bad.status).toBe('fail');
    expect(bad.summary).toContain('read:graph:b');
  });

  it('treats empty queries as normal, failures as warnings, and all-failed as a failure', () => {
    expect(graphCheck([q({ diagnosis: 'has-data', count: 3, hasMore: true }), q({})]).status).toBe('ok');
    expect(graphCheck([q({ diagnosis: 'has-data', count: 1 }), q({ diagnosis: 'failed', ok: false, error: 'boom' })]).status).toBe('warn');
    expect(graphCheck([q({ diagnosis: 'failed', ok: false })]).status).toBe('fail');
    expect(graphCheck([q({}), q({})]).status).toBe('warn');
    const rows = graphCheck([q({ diagnosis: 'has-data', count: 25, hasMore: true }), q({ diagnosis: 'empty-missing-scope', missingScopes: ['read:graph:x'] })]).rows!;
    expect(rows[0].detail).toBe('25+ results');
    expect(graphCheck([q({ diagnosis: 'has-data', count: 3, unavailable: 2 })]).rows![0].detail).toBe('3 results · 2 unavailable (deleted or no longer visible to you)');
    expect(rows[1]).toMatchObject({ status: 'fail', detail: 'No results: missing read:graph:x' });
  });

  it('reports indexing progress for the demo workspace', () => {
    expect(indexingCheck(undefined, [], true).status).toBe('info');
    const s = newSeedState('me', false, new Date());
    expect(indexingCheck(s, [], true).status).toBe('pending');
    s.status = 'complete';
    s.issues = { E1: { id: '10', key: 'PHX-1' }, S1: { id: '11', key: 'PHX-2' } };
    s.pages = { P1: '500' };
    const partial = indexingCheck(s, ['ari:cloud:jira:site:issue/10', 'ari:cloud:confluence:site:page/500'], true);
    expect(partial).toMatchObject({ status: 'pending', summary: 'Graph has indexed 2/3 demo items.' });
    expect(partial.rows![0].detail).toBe('PHX-2');
    expect(indexingCheck(s, ['ari:cloud:jira:site:issue/10', 'ari:cloud:jira:site:issue/11', 'ari:cloud:confluence:site:page/500'], true)).toMatchObject({ status: 'ok', summary: 'Graph has indexed 3/3 demo items.' });
    expect(indexingCheck(s, [], false).status).toBe('warn');
  });

  it('explains Confluence, Jira admin and LLM outcomes', () => {
    expect(confluenceCheck({ access: 'not-connected', status: 403 }).status).toBe('warn');
    expect(confluenceCheck({ access: 'ok', status: 200, space: { key: 'PHX', canCreatePage: true, demo: true } })).toMatchObject({ status: 'ok', summary: 'Connected. You can create pages in the demo space PHX.' });
    expect(confluenceCheck({ access: 'ok', status: 200, space: { key: 'X', canCreatePage: false, demo: false } }).status).toBe('warn');
    expect(confluenceCheck({ access: 'error', status: 500, message: 'x' }).status).toBe('fail');
    expect(jiraAdminCheck({ ok: true, admin: false }).status).toBe('warn');
    expect(jiraAdminCheck({ ok: true, admin: true }).status).toBe('ok');
    expect(llmCheck({ ok: false, model: 'm', ms: 1, error: 'not enabled' })).toMatchObject({ status: 'fail' });
    expect(rovoCheck('DEVELOPMENT').summary).toContain('Baton (development)');
    expect(rovoCheck('PRODUCTION').summary).not.toContain('(');
  });
});

describe('contentText', () => {
  it('reads string and part-array content and ignores unknown parts', async () => {
    const { contentText } = await import('../src/core/llm');
    expect(contentText('OK')).toBe('OK');
    expect(contentText([{ type: 'text', text: 'O' }, { type: 'image' }, 'K'])).toBe('OK');
    expect(contentText(undefined)).toBe('');
  });
});
