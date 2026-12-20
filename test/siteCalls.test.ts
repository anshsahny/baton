// The thin Forge modules, with Forge replaced: what they do to real-shaped answers.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ jira: { values: [] as unknown[] }, graph: {} as unknown, sent: [] as Array<{ query: string; variables: Record<string, unknown> }> }));
vi.mock('@forge/api', () => {
  const requestJira = async () => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(fake.jira) });
  const requestTeamworkGraph = async (query: string, variables: Record<string, unknown>) => {
    fake.sent.push({ query, variables });
    return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify(fake.graph) };
  };
  return { default: { asUser: () => ({ requestJira, requestTeamworkGraph }), asApp: () => ({ requestJira }) }, route: () => '' };
});

import { runCuratedQuery } from '../src/graph/client';
import { PERSON_QUERIES, userAri } from '../src/graph/queries';
import { bulkUsers, currentNames } from '../src/jira/rest';

const sam = { accountId: 'a1', accountType: 'atlassian', displayName: 'Sam', active: true };

beforeEach(() => {
  fake.sent.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('Jira answers null for accounts it cannot show', () => {
  beforeEach(() => void (fake.jira = { values: [null, sam] }));

  it('bulkUsers leaves them out', async () => {
    expect(await bulkUsers(['gone', 'a1'])).toMatchObject({ ok: true, data: { values: [sam] } });
  });

  it('currentNames leaves them out', async () => {
    expect([...(await currentNames(['gone', 'a1']))]).toEqual([['a1', 'Sam']]);
  });
});

it('created content is asked for without roles, and keeps only what the person created', async () => {
  const me = userAri('a1');
  const page = (id: string, author: string) => ({ node: { __typename: 'ConfluencePage', pg_id: id, pg_title: id, pg_author: { id: author, name: 'x' } } });
  fake.graph = { data: { atlassianUserContent: { edges: [page('mine', me), page('watched', userAri('a2'))], pageInfo: { hasNextPage: false, endCursor: null } } } };
  const run = await runCuratedQuery<{ pg_id: string }>(PERSON_QUERIES.find((q) => q.id === 'userCreatedContent')!, me);
  expect(run).toMatchObject({ ok: true, hasMore: false });
  expect(run.nodes.map((n) => n.pg_id)).toEqual(['mine']);
  expect(fake.sent[0].query).not.toContain('roles');
});
