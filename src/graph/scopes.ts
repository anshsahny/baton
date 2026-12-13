// Teamwork Graph scopes: one per object type (docs: platform/teamwork-graph/scopes, 2026-12-13).
// Pure data. `test/scopes.test.ts` checks that DECLARED_GRAPH_SCOPES matches manifest.yml and that
// every query's types are covered.

/** Object type → scope, for every type Baton reads or might read through a curated query. */
export const GRAPH_TYPE_SCOPES: Readonly<Record<string, string>> = {
  AtlassianUser: 'read:graph:user:atlassian',
  AtlassianTeam: 'read:graph:team:atlassian',
  AtlassianGoal: 'read:graph:goal:atlassian',
  AtlassianProject: 'read:graph:project:atlassian',
  JiraWorkItem: 'read:graph:issue:jira',
  JiraWorkItemStatus: 'read:graph:issue-status:jira',
  JiraWorkItemComment: 'read:graph:issue-comment:jira',
  JiraSpace: 'read:graph:project:jira',
  ConfluencePage: 'read:graph:page:confluence',
  ConfluenceBlogPost: 'read:graph:blogpost:confluence',
  ConfluenceSpace: 'read:graph:space:confluence',
  ConfluenceWhiteboard: 'read:graph:whiteboard:confluence',
  ConfluenceComment: 'read:graph:comment:confluence',
  ExternalPullRequest: 'read:graph:pull-request:external',
  ExternalCommit: 'read:graph:commit:external',
  ExternalBranch: 'read:graph:branch:external',
  ExternalDesign: 'read:graph:design:external',
  ExternalDocument: 'read:graph:document:external',
  ExternalCalendarEvent: 'read:graph:calendar-event:external',
  ExternalComment: 'read:graph:comment:external',
  LoomVideo: 'read:graph:video:loom',
  LoomMeeting: 'read:graph:meeting:loom',
  LoomComment: 'read:graph:comment:loom',
  AtlassianHomeComment: 'read:graph:comment:atlassian',
};

/**
 * Graph scopes declared in manifest.yml: only the object types a handoff pack uses (least
 * privilege; broad unions like atlassianUserWorkQuery simply omit the other types). Settled in
 * Phase 1, because scope changes are major versions that need admin re-consent. Forge caps an app
 * at 50 scopes in total.
 */
export const DECLARED_GRAPH_SCOPES: readonly string[] = [
  'read:graph:user:atlassian',
  'read:graph:team:atlassian',
  'read:graph:goal:atlassian',
  'read:graph:project:atlassian',
  'read:graph:issue:jira',
  'read:graph:issue-status:jira',
  'read:graph:issue-comment:jira',
  'read:graph:project:jira',
  'read:graph:page:confluence',
  'read:graph:blogpost:confluence',
  'read:graph:space:confluence',
  'read:graph:pull-request:external',
  'read:graph:calendar-event:external',
  'read:graph:video:loom',
  'read:graph:meeting:loom',
];
