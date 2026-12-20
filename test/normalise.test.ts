import { describe, expect, it } from 'vitest';
import { createdBy, normaliseAll, normaliseNode, type RawNode } from '../src/core/normalise';
import { confluenceAccess, restResult } from '../src/core/rest';
import { fixture, twgFixture } from './helpers';

const nodesOf = (name: string): RawNode[] => {
  const body = twgFixture(name).body as { data: Record<string, { edges: Array<{ node: RawNode }> }> };
  return Object.values(body.data)[0].edges.map((e) => e.node);
};
const extra = fixture<{ createdContent: RawNode[]; teams: RawNode[] }>('twg/content-and-teams.json');

describe('normaliseNode', () => {
  it('maps an aliased JiraWorkItem', () => {
    const item = normaliseNode(nodesOf('assigned-page1.json')[0], 'userAssignedWorkItems', 'assignee');
    expect(item).toEqual({
      id: 'ari:cloud:jira:site-1:issue/10001',
      type: 'workItem',
      graphType: 'JiraWorkItem',
      title: 'Retry failed card payments',
      key: 'PHX-1',
      url: 'https://example.atlassian.net/browse/PHX-1',
      status: 'In Progress',
      createdAt: '2026-12-01T10:00:00Z',
      dueAt: '2026-12-20T00:00:00Z',
      assignee: { id: 'ari:cloud:identity::user/account-1', name: 'Sam Rivera' },
      reporter: { id: 'ari:cloud:identity::user/account-2', name: 'Priya Shah' },
      relationships: ['assignee'],
      sources: ['userAssignedWorkItems'],
    });
  });

  it('maps pages and teams', () => {
    const page = normaliseNode(extra.createdContent[0], 'userCreatedContent', 'creator');
    expect(page).toMatchObject({ type: 'page', title: 'Payments retry ADR', status: 'CURRENT', owner: { name: 'Sam Rivera' } });
    const team = normaliseNode(extra.teams[0], 'userTeams', 'member');
    expect(team).toMatchObject({ type: 'team', title: 'Payments', relationships: ['member'] });
  });

  // Synthetic nodes shaped by the recorded schema (field names are validated in schemaValidation.test.ts).
  it.each([
    [
      'AtlassianGoal',
      { gl_id: 'ari:cloud:townsquare:site-1:goal/1', gl_name: 'Cut payment failures', gl_key: 'PAY-1', gl_url: 'https://home.example/goal/1', gl_dueDateEndedAt: '2027-03-31', gl_owner: { id: 'u1', name: 'Sam' } },
      { type: 'goal', title: 'Cut payment failures', key: 'PAY-1', dueAt: '2027-03-31', owner: { id: 'u1', name: 'Sam' } },
    ],
    [
      'AtlassianProject',
      { pj_id: 'ari:cloud:townsquare:site-1:project/2', pj_name: 'Retry service', pj_state: 'ON_TRACK', pj_lastUpdatedAt: '2026-12-01', pj_owner: { id: 'u1', name: 'Sam' } },
      { type: 'project', title: 'Retry service', status: 'ON_TRACK', updatedAt: '2026-12-01' },
    ],
    [
      'ExternalPullRequest',
      { pr_id: 'ari:cloud:jira:site-1:pull-request/3', pr_title: 'Add retries', pr_displayId: '#42', pr_status: 'OPEN', pr_author: { id: 'u1', name: 'Sam' } },
      { type: 'pullRequest', title: 'Add retries', key: '#42', status: 'OPEN', author: { id: 'u1', name: 'Sam' } },
    ],
    [
      'LoomMeeting',
      { lm_id: 'ari:cloud:loom:site-1:meeting/4', lm_title: 'Payments sync', lm_startsAt: '2026-12-10T10:00:00Z', lm_recorder: { id: 'u1', name: 'Sam' }, lm_video: { url: 'https://loom.example/v/4' } },
      { type: 'meeting', title: 'Payments sync', url: 'https://loom.example/v/4', createdAt: '2026-12-10T10:00:00Z', author: { id: 'u1', name: 'Sam' } },
    ],
    [
      'ExternalCalendarEvent',
      { ce_id: 'ari:cloud:graph::calendar-event/5', ce_displayName: 'On-call handover', ce_eventType: 'EVENT', ce_startedAt: '2026-12-11T09:00:00Z', ce_creator: { id: 'u1', name: 'Sam' } },
      { type: 'calendarEvent', title: 'On-call handover', status: 'EVENT', createdAt: '2026-12-11T09:00:00Z' },
    ],
    [
      'JiraWorkItemComment',
      { jc_id: 'ari:cloud:jira:site-1:comment/6', jc_webUrl: 'https://example.atlassian.net/browse/PHX-1?focusedCommentId=6', jc_author: { id: 'u1', name: 'Sam' } },
      { type: 'comment', title: 'Work item comment', url: 'https://example.atlassian.net/browse/PHX-1?focusedCommentId=6' },
    ],
  ])('maps %s', (typename, fields, expected) => {
    expect(normaliseNode({ __typename: typename, ...fields }, 'userWorkQuery', 'related')).toMatchObject({ graphType: typename, ...expected });
  });

  it('returns null for types without a selection or without an id', () => {
    expect(normaliseNode({ __typename: 'ConfluenceWhiteboard', id: 'x' }, 'q', 'viewer')).toBeNull();
    expect(normaliseNode({ __typename: 'LoomVideo' }, 'q', 'viewer')).toBeNull();
    expect(normaliseNode({ __typename: 'JiraWorkItem' }, 'q', 'viewer')).toBeNull();
    expect(normaliseNode({}, 'q', 'viewer')).toBeNull();
  });
});

describe('createdBy', () => {
  it("keeps the subject's own pages and work items, not the ones they watch or are mentioned in", () => {
    const me = { id: 'u1', name: 'Sam' };
    const other = { id: 'u2', name: 'Ada' };
    const nodes = [
      { __typename: 'ConfluencePage', pg_id: 'p1', pg_title: 'Mine', pg_author: me, pg_owner: other },
      { __typename: 'ConfluencePage', pg_id: 'p2', pg_title: 'Watched', pg_author: other, pg_owner: me },
      { __typename: 'ConfluencePage', pg_id: 'p3', pg_title: 'No author', pg_author: null },
      { __typename: 'ConfluenceBlogPost', bp_id: 'b1', bp_title: 'My post', bp_author: me },
      { __typename: 'JiraWorkItem', wi_id: 'w1', wi_summary: 'Reported', wi_reporter: me, wi_assignee: other },
      { __typename: 'JiraWorkItem', wi_id: 'w2', wi_summary: 'Mentioned', wi_reporter: other, wi_assignee: me },
      { __typename: 'ConfluenceWhiteboard' },
    ];
    expect(createdBy(nodes, 'u1').map((n) => Object.values(n)[1])).toEqual(['p1', 'b1', 'w1']);
  });
});

describe('normaliseAll', () => {
  it('merges the same item from several queries and counts what it skipped', () => {
    const { items, skipped } = normaliseAll([
      { queryId: 'userAssignedWorkItems', relationship: 'assignee', nodes: [...nodesOf('assigned-page1.json'), ...nodesOf('assigned-page2.json')] },
      { queryId: 'userCreatedContent', relationship: 'creator', nodes: extra.createdContent },
      { queryId: 'userTeams', relationship: 'member', nodes: extra.teams },
    ]);
    expect(items.map((i) => i.key ?? i.title)).toEqual(['PHX-1', 'PHX-2', 'PHX-3', 'Payments retry ADR', 'Payments']);
    const phx2 = items.find((i) => i.key === 'PHX-2')!;
    expect(phx2.relationships).toEqual(['assignee', 'creator']);
    expect(phx2.sources).toEqual(['userAssignedWorkItems', 'userCreatedContent']);
    expect(skipped).toEqual({ ConfluenceWhiteboard: 1 });
  });
});

describe('REST helpers', () => {
  it('parses success and error bodies', () => {
    expect(restResult(200, '{"a":1}')).toEqual({ ok: true, status: 200, data: { a: 1 } });
    expect(restResult(204, '')).toEqual({ ok: true, status: 204, data: null });
    expect(restResult(400, '{"errorMessages":["Bad JQL"]}')).toEqual({ ok: false, status: 400, error: 'Bad JQL' });
    expect(restResult(404, '{"errors":{"assignee":"User not found"}}')).toMatchObject({ ok: false, error: 'assignee: User not found' });
    // Jira's empty errorMessages must not hide the field errors.
    expect(restResult(400, '{"errorMessages":[],"errors":{"projectKey":"Project key in use"}}')).toMatchObject({ error: 'projectKey: Project key in use' });
    expect(restResult(400, '{"errors":[{"status":400,"code":"BAD_REQUEST","title":"Space key exists"}]}')).toMatchObject({ error: 'Space key exists' });
    expect(restResult(500, '')).toMatchObject({ error: 'HTTP 500' });
  });

  it('recognises a Jira-only install calling Confluence (Spike D)', () => {
    expect(confluenceAccess(403, '{"code":403,"message":"The app is not installed on this instance"}')).toBe('not-connected');
    expect(confluenceAccess(403, '{"message":"Forbidden"}')).toBe('forbidden');
    expect(confluenceAccess(200, '{}')).toBe('ok');
    expect(confluenceAccess(500, '')).toBe('error');
  });
});
