import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { diagnoseResult, missingScopes, scopesForTypes } from '../src/core/scopeCheck';
import { PERSON_QUERIES, requiredScopes } from '../src/graph/queries';
import { DECLARED_GRAPH_SCOPES, GRAPH_TYPE_SCOPES } from '../src/graph/scopes';

const manifest = parse(readFileSync(join(__dirname, '..', 'manifest.yml'), 'utf8')) as { permissions: { scopes: string[] } };
const manifestScopes = manifest.permissions.scopes;
const manifestGraphScopes = manifestScopes.filter((s) => s.startsWith('read:graph:'));

describe('manifest scopes', () => {
  it('declares exactly the graph scopes the code expects', () => {
    expect([...manifestGraphScopes].sort()).toEqual([...DECLARED_GRAPH_SCOPES].sort());
  });

  it('stays under the Forge limit of 50 scopes', () => {
    expect(manifestScopes.length).toBeLessThanOrEqual(50);
    expect(new Set(manifestScopes).size).toBe(manifestScopes.length);
  });

  it.each(PERSON_QUERIES.map((q) => [q.id, q] as const))('%s: every type it reads has a declared scope', (_id, q) => {
    const { scopes, unknownTypes } = requiredScopes(q);
    expect(unknownTypes).toEqual([]);
    expect(missingScopes(scopes, manifestScopes)).toEqual([]);
  });

  it('knows a scope for every union member any query selects', () => {
    for (const q of PERSON_QUERIES) for (const t of q.nodeTypes) expect(GRAPH_TYPE_SCOPES[t], `${q.id}: ${t}`).toBeDefined();
  });
});

describe('empty-with-missing-scope detection', () => {
  const required = ['read:graph:user:atlassian', 'read:graph:issue:jira'];

  it('flags an empty result when the manifest lacks a scope the query needs', () => {
    expect(diagnoseResult({ ok: true, count: 0 }, required, ['read:graph:user:atlassian'])).toEqual({
      diagnosis: 'empty-missing-scope',
      missingScopes: ['read:graph:issue:jira'],
    });
  });

  it('calls it plain empty when every scope is declared', () => {
    expect(diagnoseResult({ ok: true, count: 0 }, required, required).diagnosis).toBe('empty');
  });

  it('reports data and failures as such', () => {
    expect(diagnoseResult({ ok: true, count: 3 }, required, required).diagnosis).toBe('has-data');
    expect(diagnoseResult({ ok: false, count: 0 }, required, required).diagnosis).toBe('failed');
  });

  it('maps types to scopes and reports unknown types', () => {
    expect(scopesForTypes(['JiraWorkItem', 'AtlassianUser', 'Mystery'], GRAPH_TYPE_SCOPES)).toEqual({
      scopes: ['read:graph:issue:jira', 'read:graph:user:atlassian'],
      unknownTypes: ['Mystery'],
    });
  });
});
