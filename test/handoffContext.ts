// A gathered context shaped like the seeded Phoenix Payments workspace: the subject owns most of
// the work, three teammates own the rest, and an epic structure plus blockers connect them.

import type { GatheredContext, JiraWork, Person } from '../src/core/handoff';
import type { ContextItem } from '../src/core/types';

export const ME: Person = { accountId: 'acc-me', name: 'Sam Rivera' };
export const ADA: Person = { accountId: 'acc-ada', name: 'Ada Stone' };
export const ALANA: Person = { accountId: 'acc-alana', name: 'Alana Park' };
export const CASSI: Person = { accountId: 'acc-cassi', name: 'Cassi Moreau' };
export const NOW = new Date('2026-12-14T15:00:00Z');

const ref = (p: Person) => ({ id: `ari:cloud:identity::user/${p.accountId}`, name: p.name });
const ari = (kind: string, id: string) => `ari:cloud:${kind === 'issue' ? 'jira' : 'confluence'}:site-1:${kind}/${id}`;

function work(key: string, summary: string, assignee: Person, opts: Partial<JiraWork> = {}): JiraWork {
  const n = key.split('-')[1];
  return { id: `1000${n}`, key, summary, url: `https://example.atlassian.net/browse/${key}`, issueType: 'Story', isEpic: false, statusName: 'To Do', statusCategory: 'new', assignee, reporter: ME, links: [], commenters: [{ ...ME, count: 1 }], ...opts };
}

export function demoContext(overrides: Partial<GatheredContext> = {}): GatheredContext {
  const jira: Record<string, JiraWork> = {
    'PHX-1': work('PHX-1', 'Card payment retries', ME, { issueType: 'Epic', isEpic: true, statusName: 'In Progress', statusCategory: 'indeterminate' }),
    'PHX-5': work('PHX-5', 'Retry soft-declined card payments with backoff', ME, {
      statusName: 'In Progress',
      statusCategory: 'indeterminate',
      priority: 'High',
      dueDate: '2026-12-20',
      parent: { key: 'PHX-1', summary: 'Card payment retries' },
      links: [{ type: 'Blocks', direction: 'blockedBy', key: 'PHX-7', summary: 'Retries fire twice', statusName: 'In Progress', statusCategory: 'indeterminate', assignee: ME }],
    }),
    'PHX-7': work('PHX-7', 'Retries fire twice when the webhook times out', ME, { issueType: 'Bug', statusName: 'In Progress', statusCategory: 'indeterminate', priority: 'Highest', dueDate: '2026-12-16', parent: { key: 'PHX-1', summary: 'Card payment retries' } }),
    'PHX-10': work('PHX-10', 'Nightly payout reconciliation job', ME, {
      dueDate: '2026-12-18',
      parent: { key: 'PHX-2', summary: 'Payout reconciliation' },
      links: [{ type: 'Blocks', direction: 'blocks', key: 'PHX-13', summary: 'Alert finance when unmatched payouts exceed $10k', statusName: 'To Do', statusCategory: 'new', assignee: ADA }],
      commenters: [{ ...ME, count: 2 }, { ...CASSI, count: 1 }],
    }),
    'PHX-12': work('PHX-12', 'Runbook for payout reconciliation failures', ME, { statusName: 'Done', statusCategory: 'done', parent: { key: 'PHX-2', summary: 'Payout reconciliation' } }),
    'PHX-20': work('PHX-20', 'Scope the cardholder data environment', ME, { dueDate: '2027-01-20', parent: { key: 'PHX-4', summary: 'PCI DSS 4.0 readiness' } }),
  };
  const items: ContextItem[] = [
    { id: ari('issue', '10001'), type: 'workItem', graphType: 'JiraWorkItem', title: 'Card payment retries', key: 'PHX-1', status: 'In Progress', assignee: ref(ME), relationships: ['assignee'], sources: ['userAssignedWorkItems'] },
    { id: ari('issue', '10005'), type: 'workItem', graphType: 'JiraWorkItem', title: 'Retry soft-declined card payments with backoff', key: 'PHX-5', status: 'In Progress', assignee: ref(ME), relationships: ['assignee'], sources: ['userAssignedWorkItems'] },
    { id: ari('issue', '10007'), type: 'workItem', graphType: 'JiraWorkItem', title: 'Retries fire twice when the webhook times out', key: 'PHX-7', status: 'In Progress', assignee: ref(ME), relationships: ['assignee'], sources: ['userAssignedWorkItems'] },
    // PHX-10 isn't in the graph yet: it must come from Jira, labelled.
    { id: ari('issue', '10012'), type: 'workItem', graphType: 'JiraWorkItem', title: 'Runbook for payout reconciliation failures', key: 'PHX-12', status: 'Done', assignee: ref(ME), relationships: ['assignee'], sources: ['userAssignedWorkItems'] },
    { id: ari('issue', '10020'), type: 'workItem', graphType: 'JiraWorkItem', title: 'Scope the cardholder data environment', key: 'PHX-20', status: 'To Do', assignee: ref(ME), relationships: ['assignee'], sources: ['userAssignedWorkItems'] },
    // Reassigned to Ada since the graph indexed it: Jira says it isn't the subject's any more.
    { id: ari('issue', '10013'), type: 'workItem', graphType: 'JiraWorkItem', title: 'Alert finance', key: 'PHX-13', status: 'To Do', assignee: ref(ME), relationships: ['assignee'], sources: ['userAssignedWorkItems'] },
    { id: ari('page', '900'), type: 'page', graphType: 'ConfluencePage', title: 'Runbook: payout reconciliation failures', status: 'CURRENT', author: ref(ME), relationships: ['creator'], sources: ['userCreatedContent'] },
    { id: ari('page', '901'), type: 'page', graphType: 'ConfluencePage', title: 'ADR-001: Retry policy', status: 'CURRENT', author: ref(ME), relationships: ['creator'], sources: ['userCreatedContent'] },
    { id: ari('page', '950'), type: 'page', graphType: 'ConfluencePage', title: 'Someone else\'s page I watch', status: 'CURRENT', author: ref(ALANA), relationships: ['watcher'], sources: ['userWatchedContent'] },
    { id: 'ari:cloud:graph::pull-request/1', type: 'pullRequest', graphType: 'ExternalPullRequest', title: 'Dedupe webhook retries', key: '#42', status: 'OPEN', author: ref(ME), reviewers: [ref(ME)], relationships: ['contributor'], sources: ['userPullRequests'] },
    { id: 'ari:cloud:graph::pull-request/2', type: 'pullRequest', graphType: 'ExternalPullRequest', title: 'Old merged change', key: '#12', status: 'MERGED', author: ref(ME), relationships: ['contributor'], sources: ['userPullRequests'] },
    { id: 'ari:cloud:townsquare::goal/1', type: 'goal', graphType: 'AtlassianGoal', title: 'Recover 20% of soft declines', owner: ref(ME), dueAt: '2026-12-31', relationships: ['related'], sources: ['userWorkQuery'] },
    { id: 'ari:cloud:townsquare::goal/2', type: 'goal', graphType: 'AtlassianGoal', title: 'Someone else\'s goal', owner: ref(ADA), relationships: ['related'], sources: ['userWorkQuery'] },
    { id: 'ari:cloud:identity::team/1', type: 'team', graphType: 'AtlassianTeam', title: 'Payments', relationships: ['member'], sources: ['userTeams'] },
    { id: 'ari:cloud:graph::calendar-event/1', type: 'calendarEvent', graphType: 'ExternalCalendarEvent', title: 'Payments weekly', createdAt: '2026-12-17T16:00:00Z', author: ref(ME), attendees: [ref(ME), ref(ALANA)], relationships: ['participant'], sources: ['userCalendarEvents'] },
  ];
  return {
    version: 1,
    subject: ME,
    viewer: ME.accountId,
    items,
    jira: { ...jira, 'PHX-13': work('PHX-13', 'Alert finance when unmatched payouts exceed $10k', ADA) },
    jiraOpenWorkKnown: true,
    epicPeers: {
      'PHX-1': [
        { key: 'PHX-5', parentKey: 'PHX-1', assignee: ME, statusCategory: 'indeterminate' },
        { key: 'PHX-6', parentKey: 'PHX-1', assignee: ALANA, statusCategory: 'done' },
        { key: 'PHX-7', parentKey: 'PHX-1', assignee: ME, statusCategory: 'indeterminate' },
        { key: 'PHX-8', parentKey: 'PHX-1', assignee: CASSI, statusCategory: 'new' },
      ],
      'PHX-2': [
        { key: 'PHX-10', parentKey: 'PHX-2', assignee: ME, statusCategory: 'indeterminate' },
        { key: 'PHX-13', parentKey: 'PHX-2', assignee: ADA, statusCategory: 'new' },
      ],
      'PHX-4': [
        { key: 'PHX-20', parentKey: 'PHX-4', assignee: ME, statusCategory: 'new' },
        { key: 'PHX-21', parentKey: 'PHX-4', assignee: ALANA, statusCategory: 'indeterminate' },
      ],
    },
    epicOwners: { 'PHX-1': ME, 'PHX-2': ME, 'PHX-4': ME },
    pageContributors: { [ari('page', '900')]: [ME], [ari('page', '901')]: [ME, ALANA] },
    teams: [{ id: 'ari:cloud:identity::team/1', name: 'Payments', members: [ME, ADA, ALANA, CASSI] }],
    candidates: {
      'acc-ada': { accountId: 'acc-ada', name: ADA.name, active: true, accountType: 'atlassian', openWork: 4 },
      'acc-alana': { accountId: 'acc-alana', name: ALANA.name, active: true, accountType: 'atlassian', openWork: 9 },
      'acc-cassi': { accountId: 'acc-cassi', name: CASSI.name, active: true, accountType: 'atlassian', openWork: 22 },
    },
    sources: [
      ...['userAssignedWorkItems', 'userCreatedContent', 'userTeams', 'userPullRequests', 'userCreatedLoomVideos', 'userCalendarEvents', 'userLoomMeetings', 'userWorkQuery', 'pageContributors'].map((id) => ({ id, label: id, origin: 'graph' as const, ok: true, count: 1 })),
      { id: 'jiraOpenWork', label: 'Open work (Jira)', origin: 'jira' as const, ok: true, count: 5 },
    ],
    ...overrides,
  };
}
