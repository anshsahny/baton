// Shared domain types. Pure: no Forge imports (see CLAUDE.md).

export type ContextItemType =
  | 'workItem'
  | 'page'
  | 'blogPost'
  | 'whiteboard'
  | 'pullRequest'
  | 'commit'
  | 'branch'
  | 'design'
  | 'document'
  | 'goal'
  | 'project'
  | 'team'
  | 'meeting'
  | 'calendarEvent'
  | 'video'
  | 'comment'
  | 'space'
  | 'user'
  | 'other';

/** How the subject (usually a person) relates to an item. */
export type Relationship =
  | 'assignee'
  | 'reporter'
  | 'creator'
  | 'updater'
  | 'viewer'
  | 'watcher'
  | 'mentioned'
  | 'member'
  | 'contributor'
  | 'owner'
  | 'author'
  | 'reviewer'
  | 'participant'
  | 'related';

export interface PersonRef {
  id: string;
  name?: string | null;
}

/** One normalised piece of context, whatever graph type it came from. */
export interface ContextItem {
  /** Graph ARI, the stable identity used to merge duplicates across queries. */
  id: string;
  type: ContextItemType;
  /** Teamwork Graph `__typename`, kept for diagnostics. */
  graphType: string;
  title: string;
  key?: string;
  url?: string;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
  dueAt?: string;
  resolvedAt?: string;
  assignee?: PersonRef;
  reporter?: PersonRef;
  owner?: PersonRef;
  author?: PersonRef;
  /** Pull request reviewers (Phase 3: single-reviewer risk). */
  reviewers?: PersonRef[];
  /** Calendar event attendees. */
  attendees?: PersonRef[];
  relationships: Relationship[];
  /** Ids of the queries that returned this item. */
  sources: string[];
}
