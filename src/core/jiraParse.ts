// Jira REST responses → handoff context. Pure: no Forge imports.
//
// Issue links read from the issue's side: an entry with `outwardIssue` means "this issue <type.outward>
// outwardIssue" (this blocks it); one with `inwardIssue` means "this issue <type.inward> inwardIssue"
// (this is blocked by it).

import type { EpicPeer, JiraLink, JiraWork, Person, StatusCategory } from './handoff';

export const WORK_FIELDS = ['summary', 'status', 'priority', 'duedate', 'parent', 'issuelinks', 'reporter', 'assignee', 'issuetype', 'updated', 'comment'] as const;
export const PEER_FIELDS = ['summary', 'status', 'assignee', 'parent'] as const;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (typeof v === 'object' && v !== null ? (v as Obj) : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

export function jiraPerson(v: unknown): Person | undefined {
  const o = obj(v);
  const accountId = str(o?.accountId);
  if (!accountId) return undefined;
  return { accountId, name: str(o?.displayName) ?? 'Unknown user', ...(o?.accountType === 'app' ? { app: true as const } : {}) };
}

export function statusCategory(status: unknown): StatusCategory {
  const key = str(obj(obj(status)?.statusCategory)?.key);
  return key === 'done' ? 'done' : key === 'indeterminate' ? 'indeterminate' : 'new';
}

export function parseLinks(issuelinks: unknown): JiraLink[] {
  if (!Array.isArray(issuelinks)) return [];
  const out: JiraLink[] = [];
  for (const l of issuelinks) {
    const link = obj(l);
    const type = obj(link?.type);
    const other = obj(link?.outwardIssue) ?? obj(link?.inwardIssue);
    const key = str(other?.key);
    if (!link || !other || !key) continue;
    const outward = Boolean(obj(link.outwardIssue));
    const verb = str(outward ? type?.outward : type?.inward) ?? '';
    const blocking = /block/i.test(verb) || /block/i.test(str(type?.name) ?? '');
    const fields = obj(other.fields);
    out.push({
      type: str(type?.name) ?? 'Link',
      direction: blocking ? (outward ? 'blocks' : 'blockedBy') : 'relates',
      key,
      ...(str(fields?.summary) ? { summary: str(fields?.summary) } : {}),
      ...(str(obj(fields?.status)?.name) ? { statusName: str(obj(fields?.status)?.name) } : {}),
      statusCategory: statusCategory(fields?.status),
    });
  }
  return out;
}

export function commenters(comment: unknown): Array<Person & { count: number }> {
  const list = obj(comment)?.comments;
  if (!Array.isArray(list)) return [];
  const counts = new Map<string, Person & { count: number }>();
  for (const c of list) {
    const p = jiraPerson(obj(c)?.author);
    if (!p) continue;
    const e = counts.get(p.accountId) ?? { ...p, count: 0 };
    e.count += 1;
    counts.set(p.accountId, e);
  }
  return [...counts.values()];
}

/** Fields for reading comments (decision sources). */
export const COMMENT_FIELDS = ['summary', 'comment'] as const;

export interface JiraComment {
  id: string;
  authorId?: string;
  created?: string;
  body: unknown;
}

/** The `comment` field (search results) or a GET comments page: the comments returned, and how many exist. */
export function issueComments(comment: unknown): { comments: JiraComment[]; total: number } {
  const o = obj(comment);
  const list = Array.isArray(o?.comments) ? o.comments : [];
  const comments: JiraComment[] = [];
  for (const c of list) {
    const co = obj(c);
    const id = str(co?.id);
    if (!co || !id) continue;
    const authorId = jiraPerson(co.author)?.accountId;
    comments.push({ id, body: co.body, ...(authorId ? { authorId } : {}), ...(str(co.created) ? { created: str(co.created) } : {}) });
  }
  return { comments, total: typeof o?.total === 'number' ? o.total : comments.length };
}

export function parseWork(issue: { id: string; key: string; fields: Obj }): JiraWork {
  const f = issue.fields;
  const type = obj(f.issuetype);
  const parent = obj(f.parent);
  const parentKey = str(parent?.key);
  const assignee = jiraPerson(f.assignee);
  const reporter = jiraPerson(f.reporter);
  return {
    id: issue.id,
    key: issue.key,
    summary: str(f.summary) ?? issue.key,
    ...(str(type?.name) ? { issueType: str(type?.name) } : {}),
    // Hierarchy level 1 is the epic level in both company- and team-managed projects.
    isEpic: type?.hierarchyLevel === 1 || str(type?.name) === 'Epic',
    statusName: str(obj(f.status)?.name) ?? 'Unknown',
    statusCategory: statusCategory(f.status),
    ...(str(obj(f.priority)?.name) ? { priority: str(obj(f.priority)?.name) } : {}),
    ...(str(f.duedate) ? { dueDate: str(f.duedate) } : {}),
    ...(str(f.updated) ? { updated: str(f.updated) } : {}),
    ...(assignee ? { assignee } : {}),
    ...(reporter ? { reporter } : {}),
    ...(parentKey ? { parent: { key: parentKey, ...(str(obj(parent?.fields)?.summary) ? { summary: str(obj(parent?.fields)?.summary) } : {}) } } : {}),
    links: parseLinks(f.issuelinks),
    commenters: commenters(f.comment),
  };
}

export function parsePeer(issue: { key: string; fields: Obj }): EpicPeer | null {
  const parentKey = str(obj(issue.fields.parent)?.key);
  if (!parentKey) return null;
  const assignee = jiraPerson(issue.fields.assignee);
  return { key: issue.key, ...(str(issue.fields.summary) ? { summary: str(issue.fields.summary) } : {}), parentKey, ...(assignee ? { assignee } : {}), statusCategory: statusCategory(issue.fields.status) };
}

/** Jira keys are `[A-Z][A-Z0-9_]+-\d+`; anything else never reaches JQL. */
export const isIssueKey = (k: string) => /^[A-Z][A-Z0-9_]*-\d+$/.test(k);

/** Account ids go into JQL quoted; only the characters account ids use are allowed. */
export const isAccountId = (id: string) => /^[A-Za-z0-9:_-]{1,128}$/.test(id);

export const openWorkJql = (accountId: string) => `assignee = "${accountId}" AND statusCategory != Done ORDER BY duedate ASC, priority DESC`;
/** Items the person changed or commented on lately. Jira has no "commented by" search; this is the nearest. */
export const updatedByJql = (accountId: string, days = 90) => (isAccountId(accountId) ? `issue in updatedBy("${accountId}", "-${days}d") ORDER BY updated DESC` : null);

export const keysJql = (keys: readonly string[]) => `key in (${keys.filter(isIssueKey).join(', ')})`;
export const childrenJql = (epicKeys: readonly string[]) => `parent in (${epicKeys.filter(isIssueKey).join(', ')}) AND statusCategory != Done`;

/** Fills in each link's assignee (and fresher status) from a `key in (...)` lookup of the linked items. */
export function attachLinkAssignees(work: JiraWork[], linked: ReadonlyMap<string, JiraWork>): void {
  for (const w of work) {
    for (const l of w.links) {
      const other = linked.get(l.key);
      if (!other) continue;
      if (other.assignee) l.assignee = other.assignee;
      l.statusName = other.statusName;
      l.statusCategory = other.statusCategory;
      if (!l.summary) l.summary = other.summary;
    }
  }
}
