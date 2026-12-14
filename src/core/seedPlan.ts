// Demo workspace seeding: the plan and every decision that doesn't need the network. Pure: no
// Forge imports. src/seed/demoWorkspace.ts runs the steps against Jira and Confluence as the user.

export type AssigneeRef = 'me' | `teammate:${number}`;
export type SeedStatus = 'To Do' | 'In Progress' | 'Done';

export interface SeedIssue {
  id: string;
  type: 'Epic' | 'Story' | 'Task' | 'Bug';
  parent?: string;
  summary: string;
  description: string;
  assignee: AssigneeRef;
  status: SeedStatus;
  priority?: string;
  dueInDays?: number;
}

export interface SeedFixture {
  version: number;
  project: { key: string; name: string; description: string };
  space: { key: string; name: string; description: string };
  issues: SeedIssue[];
  links: Array<{ id: string; type: string; from: string; to: string }>;
  comments: Array<{ id: string; issue: string; body: string; decision?: boolean }>;
  pages: Array<{ id: string; title: string; body: string }>;
}

export type StepId = 'project' | 'epics' | 'issues' | 'links' | 'linkDirection' | 'statuses' | 'comments' | 'space' | 'pages';

export const STEPS: ReadonlyArray<{ id: StepId; label: string }> = [
  { id: 'project', label: 'Create the Jira project' },
  { id: 'epics', label: 'Create epics' },
  { id: 'issues', label: 'Create stories, tasks and bugs' },
  { id: 'links', label: 'Link blockers' },
  // Phase 3: workspaces seeded before the create-link fix have every blocker reversed. This checks
  // each link reads "from blocks to" and replaces reversed ones; on new workspaces it changes nothing.
  { id: 'linkDirection', label: 'Check blocker direction' },
  { id: 'statuses', label: 'Move work to its status' },
  { id: 'comments', label: 'Add comments and decisions' },
  { id: 'space', label: 'Create the Confluence space' },
  { id: 'pages', label: 'Create pages' },
];

export interface StepRecord {
  status: 'done' | 'skipped' | 'failed';
  detail?: string;
  ms?: number;
}

export interface Teammate {
  accountId: string;
  displayName: string;
}

/** Stored in app storage (KVS). Every step reads it, does only what's missing, and writes it back. */
export interface SeedState {
  version: 1;
  status: 'creating' | 'complete';
  createdBy: string;
  includeTeammates: boolean;
  startedAt: string;
  finishedAt?: string;
  teammates: Teammate[];
  project?: { id: string; key: string };
  issues: Record<string, { id: string; key: string }>;
  links: string[];
  statuses: string[];
  comments: Record<string, string>;
  space?: { id: string; key: string; homepageId?: string };
  pages: Record<string, string>;
  steps: Partial<Record<StepId, StepRecord>>;
}

export function newSeedState(createdBy: string, includeTeammates: boolean, now: Date): SeedState {
  return { version: 1, status: 'creating', createdBy, includeTeammates, startedAt: now.toISOString(), teammates: [], issues: {}, links: [], statuses: [], comments: {}, pages: {}, steps: {} };
}

/** The first step that hasn't finished (done or skipped). A failed step is retried. */
export function nextStep(state: SeedState): StepId | null {
  for (const s of STEPS) {
    const rec = state.steps[s.id];
    if (!rec || rec.status === 'failed') return s.id;
  }
  return null;
}

/** Jira keys: an uppercase letter, then uppercase letters/digits, at most 10 characters. */
export function chooseKey(preferred: string, taken: ReadonlySet<string>, max = 10): string | null {
  if (!taken.has(preferred)) return preferred;
  for (let n = 2; n <= 99; n++) {
    const candidate = `${preferred.slice(0, max - String(n).length)}${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return null;
}

interface JiraUserLike {
  accountId: string;
  accountType?: string;
  displayName?: string;
  active?: boolean;
}

/** Up to `n` active human users other than me, in a stable order. */
export function pickTeammates(users: readonly JiraUserLike[], selfId: string, n = 3): Teammate[] {
  return users
    .filter((u) => u.accountId !== selfId && u.accountType === 'atlassian' && u.active !== false && u.displayName)
    .sort((a, b) => a.displayName!.localeCompare(b.displayName!) || a.accountId.localeCompare(b.accountId))
    .slice(0, n)
    .map((u) => ({ accountId: u.accountId, displayName: u.displayName! }));
}

/** Teammate refs fall back to me when the site has fewer people (solo mode). */
export function resolveAssignee(ref: AssigneeRef, me: string, teammates: readonly Teammate[]): string {
  if (ref === 'me') return me;
  const index = Number(ref.split(':')[1]);
  return teammates[index]?.accountId ?? me;
}

export function dueDate(days: number, now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days));
  return d.toISOString().slice(0, 10);
}

/** Plain text → Atlassian Document Format, one paragraph per blank-line-separated block. */
export function adf(text: string): unknown {
  return {
    type: 'doc',
    version: 1,
    content: text
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] })),
  };
}

export interface ProjectIssueType {
  id: string;
  name: string;
  subtask?: boolean;
  hierarchyLevel?: number;
}

/** Maps the fixture's types onto the project's, with sensible fallbacks. */
export function resolveIssueTypes(types: readonly ProjectIssueType[]): Partial<Record<SeedIssue['type'], string>> {
  const byName = new Map(types.filter((t) => !t.subtask).map((t) => [t.name.toLowerCase(), t.id]));
  const epic = byName.get('epic') ?? types.find((t) => t.hierarchyLevel === 1)?.id;
  const task = byName.get('task') ?? byName.get('story');
  return {
    Epic: epic,
    Story: byName.get('story') ?? task,
    Task: task,
    Bug: byName.get('bug') ?? task,
  };
}

export interface CreateMetaField {
  fieldId: string;
  required?: boolean;
  hasDefaultValue?: boolean;
  schema?: { type?: string };
  allowedValues?: Array<{ id?: string; name?: string; value?: string }>;
}

export interface BuildContext {
  projectId: string;
  issueTypeId: string;
  me: string;
  teammates: readonly Teammate[];
  /** Fixture id → created key, for parents. */
  created: Readonly<Record<string, { key: string }>>;
  /** createmeta fields for this issue type; optional fields are only set when present. */
  fields: readonly CreateMetaField[];
  now: Date;
  label: string;
}

const HANDLED = new Set(['project', 'issuetype', 'summary', 'description', 'assignee', 'reporter', 'parent', 'priority', 'duedate', 'labels']);

/** Fields for one create request. Required string fields we don't know (e.g. Epic Name) get the summary. */
export function buildIssueFields(issue: SeedIssue, ctx: BuildContext): Record<string, unknown> {
  const has = new Map(ctx.fields.map((f) => [f.fieldId, f]));
  const fields: Record<string, unknown> = {
    project: { id: ctx.projectId },
    issuetype: { id: ctx.issueTypeId },
    summary: issue.summary,
    description: adf(issue.description),
  };
  if (has.has('assignee')) fields.assignee = { accountId: resolveAssignee(issue.assignee, ctx.me, ctx.teammates) };
  if (issue.parent && has.has('parent')) {
    const parentKey = ctx.created[issue.parent]?.key;
    if (parentKey) fields.parent = { key: parentKey };
  }
  const priority = has.get('priority');
  if (issue.priority && priority && (!priority.allowedValues || priority.allowedValues.some((v) => v.name === issue.priority))) fields.priority = { name: issue.priority };
  if (issue.dueInDays !== undefined && has.has('duedate')) fields.duedate = dueDate(issue.dueInDays, ctx.now);
  if (has.has('labels')) fields.labels = [ctx.label];
  for (const f of ctx.fields) {
    if (!f.required || f.hasDefaultValue || HANDLED.has(f.fieldId) || fields[f.fieldId] !== undefined) continue;
    if (f.schema?.type === 'string') fields[f.fieldId] = issue.summary;
  }
  return fields;
}

export interface BulkCreateResponse {
  issues?: Array<{ id: string; key: string }>;
  errors?: Array<{ failedElementNumber?: number; elementErrors?: { errorMessages?: string[]; errors?: Record<string, string> } }>;
}

/** Bulk create lists successes in request order, skipping the failed element numbers. */
/**
 * The fixture's items in creation order, so Jira's keys follow the fixture: the epics listed before
 * any other item (their own step), then everything else in order. An epic listed later (E5) is made
 * where it stands, and its children wait for the next bulk call, since a child must name its parent's key.
 */
export function creationPlan(issues: readonly SeedIssue[]): { epics: SeedIssue[]; rest: SeedIssue[] } {
  const firstOther = issues.findIndex((i) => i.type !== 'Epic');
  const cut = firstOther < 0 ? issues.length : firstOther;
  return { epics: issues.slice(0, cut), rest: issues.slice(cut) };
}

/** Items split into bulk calls: a call ends before an item whose parent is in that same call. */
export function creationWaves<T extends { id: string; parent?: string }>(items: readonly T[]): T[][] {
  const waves: T[][] = [];
  let wave: T[] = [];
  let ids = new Set<string>();
  for (const item of items) {
    if (item.parent && ids.has(item.parent)) {
      waves.push(wave);
      wave = [];
      ids = new Set();
    }
    wave.push(item);
    ids.add(item.id);
  }
  if (wave.length) waves.push(wave);
  return waves;
}

export function mapBulkResult(requested: readonly string[], res: BulkCreateResponse): { created: Record<string, { id: string; key: string }>; failed: Array<{ fixtureId: string; message: string }> } {
  const failedIdx = new Map<number, string>();
  for (const e of res.errors ?? []) {
    if (e.failedElementNumber === undefined) continue;
    const msgs = [...(e.elementErrors?.errorMessages ?? []), ...Object.entries(e.elementErrors?.errors ?? {}).map(([k, v]) => `${k}: ${v}`)];
    failedIdx.set(e.failedElementNumber, msgs.join('; ') || 'failed');
  }
  const created: Record<string, { id: string; key: string }> = {};
  const failed: Array<{ fixtureId: string; message: string }> = [];
  const ok = [...(res.issues ?? [])];
  requested.forEach((fixtureId, i) => {
    if (failedIdx.has(i)) failed.push({ fixtureId, message: failedIdx.get(i)! });
    else {
      const next = ok.shift();
      if (next) created[fixtureId] = { id: next.id, key: next.key };
      else failed.push({ fixtureId, message: 'not in the response' });
    }
  });
  return { created, failed };
}

export interface TransitionLike {
  id: string;
  name?: string;
  to?: { name?: string; statusCategory?: { key?: string } };
}

const CATEGORY: Record<SeedStatus, string> = { 'To Do': 'new', 'In Progress': 'indeterminate', Done: 'done' };

/** A transition into the target status: exact status name first, then status category. */
export function pickTransition(transitions: readonly TransitionLike[], target: SeedStatus): string | null {
  const exact = transitions.find((t) => t.to?.name?.toLowerCase() === target.toLowerCase());
  if (exact) return exact.id;
  return transitions.find((t) => t.to?.statusCategory?.key === CATEGORY[target])?.id ?? null;
}

/** Work items that need a transition after creation (everything starts in the first status). */
export function issuesNeedingStatus(fixture: SeedFixture): SeedIssue[] {
  return fixture.issues.filter((i) => i.status !== 'To Do');
}

export interface SeedProgress {
  issues: [number, number];
  links: [number, number];
  comments: [number, number];
  pages: [number, number];
}

export function seedProgress(state: SeedState, fixture: SeedFixture): SeedProgress {
  return {
    issues: [Object.keys(state.issues).length, fixture.issues.length],
    links: [state.links.length, fixture.links.length],
    comments: [Object.keys(state.comments).length, fixture.comments.length],
    pages: [Object.keys(state.pages).length, fixture.pages.length],
  };
}

export type LinkRepair = { deleteIds: string[]; create: boolean };

/**
 * From the `from` issue's `issuelinks`: is there a `type` link reading "from <outward> to"? Reversed
 * links ("to <outward> from", which show on `from` as `inwardIssue: to`) are deleted and recreated.
 */
export function linkRepair(issuelinks: unknown, type: string, toKey: string): LinkRepair {
  const links = Array.isArray(issuelinks) ? (issuelinks as Array<Record<string, any>>) : [];
  const ofType = links.filter((l) => l?.type?.name === type);
  const correct = ofType.some((l) => l?.outwardIssue?.key === toKey);
  const reversed = ofType.filter((l) => l?.inwardIssue?.key === toKey && typeof l?.id === 'string').map((l) => l.id as string);
  return { deleteIds: reversed, create: !correct };
}

/** The resource id at the end of an ARI: `ari:cloud:jira:<site>:issue/66400` → `66400`. */
export function ariResourceId(ari: string): string | null {
  const m = /^ari:cloud:[a-z-]+:[^:]*:[a-z-]+\/(.+)$/i.exec(ari);
  return m ? m[1] : null;
}

/** How many seeded work items and pages the graph returns, matched on the Jira issue id and Confluence page id. */
export function indexingProgress(state: SeedState, graphAris: Iterable<string>): { indexed: number; total: number; missing: string[] } {
  const seen = new Set<string>();
  for (const ari of graphAris) {
    const id = ariResourceId(ari);
    if (id && /:(issue|page)\//.test(ari)) seen.add(`${ari.includes(':issue/') ? 'issue' : 'page'}:${id}`);
  }
  const wanted = [
    ...Object.values(state.issues).map((i) => ({ label: i.key, found: seen.has(`issue:${i.id}`) })),
    ...Object.entries(state.pages).map(([fid, id]) => ({ label: `page ${fid}`, found: seen.has(`page:${id}`) })),
  ];
  return { indexed: wanted.filter((w) => w.found).length, total: wanted.length, missing: wanted.filter((w) => !w.found).map((w) => w.label) };
}

/** Remove may delete the space only when it holds nothing but Baton's pages (deletion skips the trash). */
export function spaceSafeToDelete(spacePageIds: readonly string[], state: SeedState): { safe: boolean; foreign: number } {
  const ours = new Set([...Object.values(state.pages), ...(state.space?.homepageId ? [state.space.homepageId] : [])]);
  const foreign = spacePageIds.filter((id) => !ours.has(id)).length;
  return { safe: foreign === 0, foreign };
}
