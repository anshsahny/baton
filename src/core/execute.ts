// Running a reviewed handoff: what will change, the state of each change, and what to run next.
// Pure: no Forge imports. src/handoff/execute.ts does the Jira and Confluence calls, as the user.
//
// Order: the Handoff work item first (everything links to it), then the handover page, then each
// work item (reassign, then a comment for the new owner), then the Handoff work item is updated
// with the results. Every step can be run again safely (see `classifyAssignee` and `MARKER`).

import { firstName, REASONS, SECTIONS, type Decision, type HandoffReason, type Pack, type Person, type Risk, type SectionId } from './handoff';
import { isIssueKey } from './jiraParse';
import { effectiveReview, type Review } from './review';

export type TaskStatus = 'pending' | 'done' | 'failed' | 'skipped';

/** What the person running the handoff saw for an item before confirming. */
export type ItemAction =
  /** Assigned to the person leaving: reassign it and comment for the new owner. */
  | 'reassign'
  /** Already assigned to the chosen successor: comment only. */
  | 'already'
  /** Someone else (or nobody) owns it now: leave it alone. */
  | 'changed'
  /** Included, but nobody was chosen: listed as needing an owner. */
  | 'unowned'
  /** Not a Jira work item (page, pull request, goal, meeting): listed on the handover page. */
  | 'list';

export interface ItemTask {
  itemId: string;
  section: SectionId;
  typeLabel: string;
  title: string;
  key?: string;
  url?: string;
  successor: Person | null;
  /** Baton's reasons, when the successor is one of its suggestions. */
  reasons: string[];
  /** Planned when confirmed; the run checks the assignee again. */
  action: ItemAction;
  status: TaskStatus;
  attempts: number;
  /** Assignee before and after this run (Jira work items). */
  assignee?: { before: Person | null; after: Person | null };
  commentId?: string;
  /** A comment from an earlier run was found and kept (nothing posted twice). */
  commentKept?: boolean;
  /** Why it was skipped, or what's worth knowing, in plain words. */
  note?: string;
  error?: string;
}

export interface TrackerTask {
  status: TaskStatus;
  attempts: number;
  project: { id: string; key: string; name: string };
  summary: string;
  key?: string;
  id?: string;
  url?: string;
  error?: string;
}

export interface PageTask {
  status: TaskStatus;
  attempts: number;
  title: string;
  space?: { id: string; key: string; name: string };
  id?: string;
  url?: string;
  /** Updated in place on a later run instead of created again. */
  version?: number;
  note?: string;
  error?: string;
}

export interface FinishTask {
  status: TaskStatus;
  attempts: number;
  error?: string;
}

export interface Execution {
  version: 1;
  handoffId: string;
  /** Short reference written into everything Baton posts, so a later run recognises its own comments. */
  ref: string;
  by: Person;
  subject: Person;
  reason: HandoffReason;
  lastDay?: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  /** Site origin (https://x.atlassian.net), learned from Jira's responses. */
  siteUrl?: string;
  tracker: TrackerTask;
  page: PageTask;
  items: ItemTask[];
  finish: FinishTask;
  /** What the content needs, copied when confirmed so the run never depends on later changes. */
  decisions: Decision[];
  risks: Risk[];
  /** The pack's AI summary, as reviewed (each line's references were checked when it was made). */
  summary: string[];
}

export type ExecutionState = 'running' | 'done' | 'partial';

/** One change Baton made (or tried to make) as the user. Stored per handoff; only its creator can read it. */
export interface AuditEntry {
  at: string;
  /** Account id of the person who ran the handoff. */
  by: string;
  action: 'run.start' | 'run.retry' | 'tracker.create' | 'tracker.update' | 'page.create' | 'page.update' | 'item.reassign' | 'item.comment' | 'item.skip';
  /** Work item key, page title, or what the run covered. */
  target: string;
  url?: string;
  before?: string;
  after?: string;
  ok: boolean;
  detail?: string;
}

export interface ExecutionCounts {
  items: number;
  reassigned: number;
  already: number;
  commented: number;
  listed: number;
  unowned: number;
  skipped: number;
  failed: number;
  pending: number;
  people: number;
}

/** Written into every comment Baton posts; a later run looks for it before posting again. */
export const markerText = (ref: string) => `Baton handoff ref ${ref}`;
export const refOf = (handoffId: string) => handoffId.replace(/-/g, '').slice(0, 8);

export const REASON_PHRASE: Record<HandoffReason, string> = {
  leave: 'going on leave',
  'team-change': 'changing teams',
  departure: 'leaving the company',
  other: 'handing over their work',
};

export const reasonLabel = (r: HandoffReason) => REASONS.find((x) => x.id === r)?.label ?? 'Handoff';

/** "Fri, Dec 18" for an ISO date (YYYY-MM-DD), read as a calendar day. */
export function formatDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "Dec 13, 2026" for a timestamp. */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function trackerSummary(subject: Person, reason: HandoffReason): string {
  return `Handoff: ${subject.name} (${reasonLabel(reason).toLowerCase()})`.slice(0, 250);
}

export function pageTitle(subject: Person, now: Date): string {
  return `Handover: ${subject.name}, ${formatDate(now.toISOString())}`;
}

/** Included items, in pack order, with what will happen to each (before the current assignees are known). */
export function planItems(pack: Pack, review?: Review): ItemTask[] {
  const state = effectiveReview(pack, review);
  const tasks: ItemTask[] = [];
  for (const s of SECTIONS) {
    for (const item of pack.sections[s.id]) {
      const eff = state.items[item.id];
      if (!eff?.include) continue;
      const isJira = s.id === 'openWork' && item.type === 'workItem' && !!item.key && isIssueKey(item.key);
      const suggestion = eff.successor ? item.successors.find((x) => x.accountId === eff.successor!.accountId) : undefined;
      const action: ItemAction = !isJira ? 'list' : eff.successor ? 'reassign' : 'unowned';
      tasks.push({
        itemId: item.id,
        section: s.id,
        typeLabel: item.typeLabel,
        title: item.title,
        ...(item.key ? { key: item.key } : {}),
        ...(item.url ? { url: item.url } : {}),
        successor: eff.successor,
        reasons: suggestion?.reasons.slice(0, 3) ?? [],
        action,
        status: action === 'reassign' ? 'pending' : 'skipped',
        attempts: 0,
        ...(action === 'unowned' ? { note: 'No successor chosen: listed as needing an owner.' } : {}),
        ...(action === 'list' ? { note: eff.successor ? 'Listed on the handover page.' : 'Listed on the handover page as needing an owner.' } : {}),
      });
    }
  }
  return tasks;
}

/** What to do given who owns a work item now. Used in the preview and again just before each change. */
export function classifyAssignee(current: Person | null, subjectId: string, successor: Person | null): ItemAction {
  if (!successor) return 'unowned';
  if (current?.accountId === successor.accountId) return 'already';
  if (current?.accountId === subjectId) return 'reassign';
  return 'changed';
}

export function changedNote(current: Person | null): string {
  return current ? `Now assigned to ${current.name}: left as it is.` : 'Unassigned since the pack was built: left as it is.';
}

/** Decisions the reviewer kept, and the risks that touch included items. */
export function contentFor(pack: Pack, review: Review | undefined, items: readonly ItemTask[]): Pick<Execution, 'decisions' | 'risks' | 'summary'> {
  const state = effectiveReview(pack, review);
  const included = new Set(items.map((i) => i.itemId));
  return {
    decisions: (pack.ai?.decisions ?? []).filter((d) => state.decisions[d.id]),
    risks: pack.risks.filter((r) => r.itemIds.some((id) => included.has(id))),
    summary: (pack.ai?.summary?.overview ?? []).map((l) => l.text).filter(Boolean),
  };
}

/** Decisions that belong to an item: comments on that work item, or the page itself. */
export function decisionsFor(task: Pick<ItemTask, 'itemId' | 'key'>, decisions: readonly Decision[]): Decision[] {
  return decisions.filter((d) => (task.key && d.key === task.key) || d.itemId === task.itemId);
}

export function risksFor(task: Pick<ItemTask, 'itemId'>, risks: readonly Risk[]): Risk[] {
  const order = { high: 0, medium: 1, low: 2 } as const;
  return risks.filter((r) => r.itemIds.includes(task.itemId)).sort((a, b) => order[a.severity] - order[b.severity]);
}

export function newExecution(args: {
  handoffId: string;
  by: Person;
  subject: Person;
  reason: HandoffReason;
  lastDay?: string;
  now: Date;
  project: TrackerTask['project'];
  space: PageTask['space'] | null;
  /** Why there's no page (Confluence not connected, or not chosen). */
  noPageNote?: string;
  items: ItemTask[];
  content: Pick<Execution, 'decisions' | 'risks' | 'summary'>;
}): Execution {
  const at = args.now.toISOString();
  return {
    version: 1,
    handoffId: args.handoffId,
    ref: refOf(args.handoffId),
    by: args.by,
    subject: args.subject,
    reason: args.reason,
    ...(args.lastDay ? { lastDay: args.lastDay } : {}),
    startedAt: at,
    updatedAt: at,
    tracker: { status: 'pending', attempts: 0, project: args.project, summary: trackerSummary(args.subject, args.reason) },
    page: args.space
      ? { status: 'pending', attempts: 0, title: pageTitle(args.subject, args.now), space: args.space }
      : { status: 'skipped', attempts: 0, title: pageTitle(args.subject, args.now), note: args.noPageNote ?? 'No handover page: the work item holds the handover.' },
    items: args.items,
    finish: { status: 'pending', attempts: 0 },
    ...args.content,
  };
}

export type NextStep = { kind: 'tracker' } | { kind: 'page' } | { kind: 'items'; indexes: number[] } | { kind: 'finish' } | null;

/** The next thing to run. Items wait for the tracker and page (their comments link to both). */
export function nextStep(exec: Execution, batch = 5): NextStep {
  if (exec.tracker.status === 'pending') return { kind: 'tracker' };
  if (exec.page.status === 'pending') return { kind: 'page' };
  const indexes = exec.items.flatMap((t, i) => (t.status === 'pending' ? [i] : [])).slice(0, batch);
  if (indexes.length) return { kind: 'items', indexes };
  if (exec.finish.status === 'pending') return { kind: 'finish' };
  return null;
}

export function executionState(exec: Execution): ExecutionState {
  const all = [exec.tracker.status, exec.page.status, exec.finish.status, ...exec.items.map((t) => t.status)];
  if (all.includes('pending')) return 'running';
  return all.includes('failed') ? 'partial' : 'done';
}

export function executionCounts(exec: Execution): ExecutionCounts {
  const items = exec.items;
  // Reassigned in Jira, even if the comment after it failed: `assignee` is only set once Jira accepted it.
  const moved = items.filter((t) => t.assignee && t.assignee.after?.accountId !== t.assignee.before?.accountId);
  return {
    items: items.length,
    reassigned: moved.length,
    already: items.filter((t) => t.status === 'done' && t.action === 'already').length,
    commented: items.filter((t) => t.commentId).length,
    listed: items.filter((t) => t.action === 'list').length,
    unowned: items.filter((t) => t.action === 'unowned').length,
    skipped: items.filter((t) => t.action === 'changed' && t.status === 'skipped').length,
    failed: items.filter((t) => t.status === 'failed').length + [exec.tracker, exec.page, exec.finish].filter((t) => t.status === 'failed').length,
    pending: items.filter((t) => t.status === 'pending').length,
    people: new Set(items.filter((t) => t.successor && t.action !== 'changed').map((t) => t.successor!.accountId)).size,
  };
}

/**
 * Development check that a re-run is safe: every step runs again as if each earlier attempt had died
 * before saving what it made, so the run has to find its own work item, page and comments instead of
 * making them twice. Who each item was reassigned from is kept (Jira now shows the new owner).
 */
export function replayAll(exec: Execution, now: Date): number {
  let n = 0;
  const t = exec.tracker;
  if (t.status !== 'pending') {
    for (const k of ['key', 'id', 'url', 'error'] as const) delete t[k];
    Object.assign(t, { status: 'pending', attempts: Math.max(t.attempts, 1) });
    n++;
  }
  const p = exec.page;
  if (p.status === 'done' || p.status === 'failed') {
    for (const k of ['id', 'url', 'version', 'error'] as const) delete p[k];
    Object.assign(p, { status: 'pending', attempts: Math.max(p.attempts, 1) });
    n++;
  }
  for (const i of exec.items) {
    if ((i.status === 'done' || i.status === 'failed') && (i.action === 'reassign' || i.action === 'already')) {
      for (const k of ['commentId', 'commentKept', 'error'] as const) delete i[k];
      i.status = 'pending';
      n++;
    }
  }
  exec.finish = { status: 'pending', attempts: exec.finish.attempts };
  delete exec.finishedAt;
  exec.updatedAt = now.toISOString();
  return n;
}

/** Puts failed steps back in the queue; the Handoff work item is updated again at the end. Returns how many. */
export function retryFailed(exec: Execution, now: Date): number {
  let n = 0;
  for (const t of [exec.tracker, exec.page, ...exec.items]) {
    if (t.status === 'failed') {
      t.status = 'pending';
      delete t.error;
      n++;
    }
  }
  if (n || exec.finish.status === 'failed') {
    exec.finish = { status: 'pending', attempts: exec.finish.attempts };
    delete exec.finishedAt;
  }
  exec.updatedAt = now.toISOString();
  return n + (exec.finish.status === 'pending' && n === 0 ? 1 : 0);
}

/** The work type for the Handoff work item: Task if the project has it, else any standard (non-sub-task, non-epic) type. */
export function pickTrackerType(types: ReadonlyArray<{ id: string; name: string; subtask?: boolean; hierarchyLevel?: number }>): { id: string; name: string } | undefined {
  const standard = types.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  return standard.find((t) => t.name.toLowerCase() === 'task') ?? standard[0];
}

/** Most common Jira project among the items (by key), if it's one the user can create work in. */
export function defaultProject<T extends { key: string }>(items: readonly ItemTask[], projects: readonly T[]): T | undefined {
  const counts = new Map<string, number>();
  for (const t of items) if (t.key) counts.set(t.key.split('-')[0], (counts.get(t.key.split('-')[0]) ?? 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => projects.find((p) => p.key === k)).find(Boolean);
  return best ?? projects[0];
}

/** Most common Confluence space among the items' page links, if the user can see it. */
export function defaultSpace<T extends { key: string }>(items: readonly ItemTask[], spaces: readonly T[]): T | undefined {
  const counts = new Map<string, number>();
  for (const t of items) {
    const m = /\/wiki\/spaces\/([^/?#]+)/.exec(t.url ?? '');
    if (m) counts.set(decodeURIComponent(m[1]), (counts.get(decodeURIComponent(m[1])) ?? 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => spaces.find((s) => s.key === k)).find(Boolean);
  return best ?? spaces[0];
}

/**
 * https://x.atlassian.net from the site's base URL. Never the API gateway (api.atlassian.com): through
 * Forge, `self` links in API responses point there, and people can't open them (FINDINGS, Phase 6).
 */
export function originOf(url: string | undefined): string | undefined {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'https:' && u.hostname !== 'api.atlassian.com' ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** First names when they're unambiguous in this handoff, else full names. */
export const nameOf = (p: Person, others: readonly Person[] = []) =>
  others.some((o) => o.accountId !== p.accountId && firstName(o.name) === firstName(p.name)) ? p.name : firstName(p.name);
