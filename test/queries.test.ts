import { parse, type FieldNode, type InlineFragmentNode, type OperationDefinitionNode } from 'graphql';
import { describe, expect, it } from 'vitest';
import { buildQueryText, operationName, ALL_QUERIES, queryVariables, userAri } from '../src/graph/queries';

// Phase 0: `[company≥3]_[operation≥4]`, ≤ 100 chars.
const OPERATION_NAME_RULE = /^[A-Za-z0-9]{3,}_[A-Za-z0-9_]{4,}$/;

describe('curated queries', () => {
  it('have unique ids and valid operation names', () => {
    const ids = ALL_QUERIES.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const q of ALL_QUERIES) {
      expect(operationName(q)).toMatch(OPERATION_NAME_RULE);
      expect(operationName(q).length).toBeLessThanOrEqual(100);
    }
  });

  it.each(ALL_QUERIES.map((q) => [q.id, q] as const))('%s parses, is named, and pages', (_id, q) => {
    const doc = parse(buildQueryText(q));
    const op = doc.definitions[0] as OperationDefinitionNode;
    expect(op.name?.value).toBe(operationName(q));
    const vars = op.variableDefinitions?.map((v) => v.variable.name.value);
    expect(vars).toEqual(expect.arrayContaining([q.subjectArg, 'first', 'after']));
    const root = op.selectionSet.selections[0] as FieldNode;
    expect(root.name.value).toBe(q.field);
    const keys = root.selectionSet!.selections.map((s) => (s as FieldNode).name.value);
    expect(keys).toEqual(['edges', 'pageInfo']);
  });

  it('aliases every union-member field so members never conflict', () => {
    for (const q of ALL_QUERIES) {
      const op = parse(buildQueryText(q)).definitions[0] as OperationDefinitionNode;
      const edges = (op.selectionSet.selections[0] as FieldNode).selectionSet!.selections[0] as FieldNode;
      const node = edges.selectionSet!.selections[0] as FieldNode;
      const responseKeys = new Set<string>();
      for (const sel of node.selectionSet!.selections) {
        if (sel.kind === 'Field') continue; // __typename
        for (const f of (sel as InlineFragmentNode).selectionSet.selections as FieldNode[]) {
          expect(f.alias, `${q.id}: ${f.name.value}`).toBeDefined();
          const key = f.alias!.value;
          expect(responseKeys.has(key), `${q.id}: duplicate ${key}`).toBe(false);
          responseKeys.add(key);
        }
      }
    }
  });

  it('builds variables from the subject and fixed args', () => {
    const q = ALL_QUERIES.find((x) => x.id === 'userCreatedContent')!;
    expect(queryVariables(q, userAri('abc'))).toEqual({ userId: 'ari:cloud:identity::user/abc', since: 'P3650D' });
  });

  it('never filters by role: the graph fails those queries (FINDINGS, Phases 1 and 9)', () => {
    for (const q of ALL_QUERIES) expect(Object.keys(q.args ?? {}), q.id).not.toContain('roles');
  });

  it('uses day durations for since (P1Y is rejected by the API)', () => {
    for (const q of ALL_QUERIES) {
      const since = q.args?.since?.value;
      if (since !== undefined) expect(since).toMatch(/^P\d+D$/);
    }
  });
});
