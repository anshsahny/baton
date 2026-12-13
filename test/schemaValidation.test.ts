// Validates every query Baton sends against the real Teamwork Graph schema, recorded from the demo
// site in Phase 1 (test/fixtures/twg-schema.json; refresh with "Snapshot schema to logs" +
// scripts/fixtures-from-logs.mjs). Catches unknown fields, wrong argument types, missing required
// arguments, fragments on non-members and FieldsConflict before anything is deployed.

import { buildClientSchema, getNamedType, isObjectType, isUnionType, NoUnusedFragmentsRule, parse, specifiedRules, validate, type IntrospectionQuery } from 'graphql';
import { describe, expect, it } from 'vitest';
import { aliasedFields, SELECTIONS } from '../src/core/selections';
import { SCHEMA_SNAPSHOT_QUERY } from '../src/graph/introspection';
import { buildQueryText, PERSON_QUERIES } from '../src/graph/queries';
import { GRAPH_TYPE_SCOPES } from '../src/graph/scopes';
import { fixture } from './helpers';

const schema = buildClientSchema(fixture<IntrospectionQuery>('twg-schema.json'));
const queryType = schema.getQueryType()!;

function nodeUnionMembers(fieldName: string): string[] {
  const field = queryType.getFields()[fieldName];
  const connection = getNamedType(field.type);
  if (!isObjectType(connection)) throw new Error(`${fieldName}: connection is not an object type`);
  const edge = getNamedType(connection.getFields().edges.type);
  if (!isObjectType(edge)) throw new Error(`${fieldName}: edge is not an object type`);
  const node = getNamedType(edge.getFields().node.type);
  return isUnionType(node) ? node.getTypes().map((t) => t.name) : [node.name];
}

describe('queries validate against the recorded schema', () => {
  it.each(PERSON_QUERIES.map((q) => [q.id, q] as const))('%s', (_id, q) => {
    const errors = validate(schema, parse(buildQueryText(q)));
    expect(errors.map((e) => e.message)).toEqual([]);
  });

  it.each(PERSON_QUERIES.map((q) => [q.id, q] as const))('%s only lists real union members', (_id, q) => {
    const members = nodeUnionMembers(q.field);
    for (const t of q.nodeTypes) expect(members, `${q.field} has no member ${t}`).toContain(t);
  });

  it('the schema snapshot query validates', () => {
    expect(validate(schema, parse(SCHEMA_SNAPSHOT_QUERY)).map((e) => e.message)).toEqual([]);
  });
});

describe('type selections', () => {
  const rules = specifiedRules.filter((r) => r !== NoUnusedFragmentsRule);

  it.each(Object.keys(SELECTIONS))('%s selects only real fields', (typeName) => {
    const doc = parse(`fragment F on ${typeName} { ${aliasedFields(typeName)} }`);
    expect(validate(schema, doc, rules).map((e) => e.message)).toEqual([]);
  });

  it('use unique alias prefixes and have a scope for every type they read', () => {
    const prefixes = Object.values(SELECTIONS).map((s) => s.prefix);
    expect(new Set(prefixes).size).toBe(prefixes.length);
    for (const [typeName, sel] of Object.entries(SELECTIONS)) {
      for (const t of [typeName, ...sel.nestedTypes]) expect(GRAPH_TYPE_SCOPES[t], `${typeName}: no scope for ${t}`).toBeDefined();
    }
  });
});
