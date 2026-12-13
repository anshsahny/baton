// Curated Teamwork Graph queries Baton uses: definitions and query-text builders. Pure (no Forge
// imports); src/graph/client.ts is the only module that sends them.
//
// Verified rules (docs/FINDINGS.md, Phase 0):
// - Operation names must match `[company≥3]_[operation≥4]`; we use `Baton_<id>`.
// - `first` ≤ 25; page with `pageInfo { hasNextPage endCursor }`.
// - Nodes are unions: select members with inline fragments, aliasing every field per type.
// - `since` takes day durations (`P365D`), never `P1Y`.

import { scopesForTypes } from '../core/scopeCheck';
import { inlineFragment, SELECTIONS } from '../core/selections';
import type { Relationship } from '../core/types';
import { GRAPH_TYPE_SCOPES } from './scopes';

export const OPERATION_PREFIX = 'Baton_';

export type QuerySubject = 'user' | 'workItem' | 'page' | 'team' | 'space';

const SUBJECT_TYPE: Readonly<Record<QuerySubject, string>> = {
  user: 'AtlassianUser',
  workItem: 'JiraWorkItem',
  page: 'ConfluencePage',
  team: 'AtlassianTeam',
  space: 'JiraSpace',
};

export interface FixedArg {
  /** GraphQL type of the variable, e.g. `[AtlassianUserWorkItemRole!]`. */
  type: string;
  value: unknown;
}

export interface CuratedQuery {
  /** Becomes the operation name `Baton_<id>`. */
  id: string;
  /** Curated Query field. */
  field: string;
  label: string;
  subject: QuerySubject;
  /** Argument that takes the subject's ARI (`userId`, `id`, `teamAri`, `spaceAri`). */
  subjectArg: string;
  args?: Readonly<Record<string, FixedArg>>;
  /** Union members of the field's node type, from schema introspection. */
  nodeTypes: readonly string[];
  /** How the subject relates to the returned nodes. */
  relationship: Relationship;
}

const WORK_ITEM = ['JiraWorkItem'] as const;
const CONTENT = ['ConfluencePage', 'ConfluenceBlogPost', 'JiraWorkItem'] as const;
const roles = (type: string, ...values: string[]): FixedArg => ({ type: `[${type}!]`, value: values });
const since = (days: number): FixedArg => ({ type: 'String!', value: `P${days}D` });

/** Queries about one person: the raw material of a handoff pack. */
export const PERSON_QUERIES: readonly CuratedQuery[] = [
  { id: 'userAssignedWorkItems', field: 'atlassianUserAssignedJiraWorkItems', label: 'Assigned work items', subject: 'user', subjectArg: 'userId', nodeTypes: WORK_ITEM, relationship: 'assignee' },
  { id: 'userReportedWorkItems', field: 'atlassianUserReportedJiraWorkItems', label: 'Reported work items', subject: 'user', subjectArg: 'userId', nodeTypes: WORK_ITEM, relationship: 'reporter' },
  // Not used: the `roles` filter on atlassianUserWorkItems and atlassianUserGoalsAndProjects fails
  // intermittently server-side (OperationNotSupported "In evaluation not implemented yet"; see
  // docs/FINDINGS.md, Phase 1). atlassianUserWorkQuery returns those work items, goals and projects
  // anyway, and goals/projects carry an `owner` field.
  {
    id: 'userCreatedContent',
    field: 'atlassianUserContent',
    label: 'Created pages and posts',
    subject: 'user',
    subjectArg: 'userId',
    args: { roles: roles('AtlassianUserContentRole', 'CREATED'), since: since(3650) },
    nodeTypes: CONTENT,
    relationship: 'creator',
  },
  {
    id: 'userWatchedContent',
    field: 'atlassianUserContent',
    label: 'Watched content (365 days)',
    subject: 'user',
    subjectArg: 'userId',
    args: { roles: roles('AtlassianUserContentRole', 'WATCHES'), since: since(365) },
    nodeTypes: CONTENT,
    relationship: 'watcher',
  },
  {
    id: 'userMentionedContent',
    field: 'atlassianUserContent',
    label: 'Mentioned in (90 days)',
    subject: 'user',
    subjectArg: 'userId',
    args: { roles: roles('AtlassianUserContentRole', 'MENTIONED'), since: since(90) },
    nodeTypes: CONTENT,
    relationship: 'mentioned',
  },
  { id: 'userTeams', field: 'atlassianUserInTeams', label: 'Teams', subject: 'user', subjectArg: 'userId', nodeTypes: ['AtlassianTeam'], relationship: 'member' },
  {
    id: 'userRecentlyViewed',
    field: 'atlassianUserRecentlyViewed',
    label: 'Recently viewed (30 days)',
    subject: 'user',
    subjectArg: 'userId',
    args: { since: since(30) },
    nodeTypes: ['JiraWorkItem', 'ConfluencePage', 'ConfluenceBlogPost', 'AtlassianGoal', 'AtlassianProject', 'LoomVideo'],
    relationship: 'viewer',
  },
  // No roles: created and reviewed both matter for a handoff, and `roles` is unreliable elsewhere.
  {
    id: 'userPullRequests',
    field: 'atlassianUserPullRequests',
    label: 'Pull requests (180 days)',
    subject: 'user',
    subjectArg: 'userId',
    args: { since: since(180) },
    nodeTypes: ['ExternalPullRequest'],
    relationship: 'contributor',
  },
  { id: 'userCreatedLoomVideos', field: 'atlassianUserCreatedLoomVideos', label: 'Created Loom videos', subject: 'user', subjectArg: 'userId', nodeTypes: ['LoomVideo'], relationship: 'creator' },
  // `window` format isn't documented; `P30D` is accepted (Phase 1: empty result, no error).
  {
    id: 'userCalendarEvents',
    field: 'atlassianUserLinkedExternalCalendarEvents',
    label: 'Calendar events (30 days)',
    subject: 'user',
    subjectArg: 'userId',
    args: { window: { type: 'String!', value: 'P30D' } },
    nodeTypes: ['ExternalCalendarEvent'],
    relationship: 'participant',
  },
  {
    id: 'userLoomMeetings',
    field: 'atlassianUserLinkedLoomMeetings',
    label: 'Loom meetings (30 days)',
    subject: 'user',
    subjectArg: 'userId',
    args: { window: { type: 'String!', value: 'P30D' } },
    nodeTypes: ['LoomMeeting'],
    relationship: 'participant',
  },
  {
    id: 'userWorkQuery',
    field: 'atlassianUserWorkQuery',
    label: 'All work (broad)',
    subject: 'user',
    subjectArg: 'userId',
    // Every member of AtlassianUserWorkQueryResponse; members without a selection (or whose scope
    // Baton doesn't request, e.g. whiteboards) come back as `__typename` only, or not at all.
    nodeTypes: [
      'JiraWorkItem',
      'ConfluencePage',
      'AtlassianProject',
      'AtlassianGoal',
      'ExternalPullRequest',
      'LoomVideo',
      'ConfluenceBlogPost',
      'ConfluenceWhiteboard',
      'ExternalCommit',
      'ExternalBranch',
      'ExternalDesign',
      'ExternalCalendarEvent',
      'ExternalDocument',
      'JiraWorkItemComment',
      'ConfluenceComment',
      'ExternalComment',
      'LoomComment',
      'AtlassianHomeComment',
    ],
    relationship: 'related',
  },
];

/** Queries about one item or team, used to find who else knows the subject's work (Phase 3). */
export const ITEM_QUERIES = {
  teamMembers: { id: 'teamMembers', field: 'atlassianTeamMembers', label: 'Team members', subject: 'team', subjectArg: 'teamAri', nodeTypes: ['AtlassianUser'], relationship: 'member' },
  pageContributors: { id: 'pageContributors', field: 'confluencePageContributors', label: 'Page contributors', subject: 'page', subjectArg: 'id', nodeTypes: ['AtlassianUser'], relationship: 'contributor' },
} as const satisfies Record<string, CuratedQuery>;

/** Every query Baton sends, for validation and scope checks. */
export const ALL_QUERIES: readonly CuratedQuery[] = [...PERSON_QUERIES, ...Object.values(ITEM_QUERIES)];

export function operationName(q: CuratedQuery): string {
  return `${OPERATION_PREFIX}${q.id}`;
}

export function buildQueryText(q: CuratedQuery): string {
  const extra = Object.entries(q.args ?? {});
  const varDefs = [`$${q.subjectArg}: ID!`, ...extra.map(([name, a]) => `$${name}: ${a.type}`), '$first: Int', '$after: String'];
  const callArgs = [q.subjectArg, ...extra.map(([name]) => name), 'first', 'after'].map((n) => `${n}: $${n}`);
  const fragments = q.nodeTypes.map(inlineFragment).filter(Boolean).join(' ');
  return `query ${operationName(q)}(${varDefs.join(', ')}) { ${q.field}(${callArgs.join(', ')}) { edges { node { __typename ${fragments} } } pageInfo { hasNextPage endCursor } } }`;
}

/** Variables except `first`/`after`, which the paginator adds per page. */
export function queryVariables(q: CuratedQuery, subjectId: string): Record<string, unknown> {
  const vars: Record<string, unknown> = { [q.subjectArg]: subjectId };
  for (const [name, a] of Object.entries(q.args ?? {})) vars[name] = a.value;
  return vars;
}

/** Graph types this query reads that we select fields from: subject, selected members, nested types. */
export function readTypes(q: CuratedQuery): string[] {
  const types = new Set<string>([SUBJECT_TYPE[q.subject]]);
  for (const t of q.nodeTypes) {
    const sel = SELECTIONS[t];
    if (!sel) continue;
    types.add(t);
    for (const nested of sel.nestedTypes) types.add(nested);
  }
  return [...types];
}

export function requiredScopes(q: CuratedQuery): { scopes: string[]; unknownTypes: string[] } {
  return scopesForTypes(readTypes(q), GRAPH_TYPE_SCOPES);
}

export function userAri(accountId: string): string {
  return `ari:cloud:identity::user/${accountId}`;
}
