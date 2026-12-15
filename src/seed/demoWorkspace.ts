// "Create demo workspace" and "Remove demo workspace" (Setup tab). Everything is created as the
// signed-in user, so they own it and the Teamwork Graph links it to them. Resolvers have a 25 s
// limit and consumers can't act as the user (Spike C), so the UI runs one step per call; state in
// app storage makes every step idempotent.

import { kvs } from '@forge/kvs';
import {
  linkRepair,
  buildIssueFields,
  chooseKey,
  issuesNeedingStatus,
  creationPlan,
  creationWaves,
  mapBulkResult,
  newSeedState,
  nextStep,
  pickTeammates,
  pickTransition,
  resolveIssueTypes,
  seedProgress,
  spaceSafeToDelete,
  STEPS,
  adf,
  type BulkCreateResponse,
  type CreateMetaField,
  type SeedFixture,
  type SeedIssue,
  type SeedState,
  type StepId,
  type StepRecord,
} from '../core/seedPlan';
import * as conf from '../confluence/rest';
import * as jira from '../jira/rest';
import type { DemoRemoveResult, DemoStepResult, DemoView } from '../shared/defs';
import phoenix from './fixtures/phoenix.json';

const fixture = phoenix as SeedFixture;
const STATE_KEY = 'demo:workspace';
const LOCK_KEY = 'demo:lock';
const LABEL = 'baton-demo';

const done = (detail?: string): StepRecord => ({ status: 'done', ...(detail ? { detail } : {}) });
const failed = (detail: string): StepRecord => ({ status: 'failed', detail: detail.slice(0, 400) });
const skipped = (detail: string): StepRecord => ({ status: 'skipped', detail });

async function inBatches<T>(items: readonly T[], size: number, fn: (item: T) => Promise<void>, afterBatch: () => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
    await afterBatch();
  }
}

const loadState = () => kvs.get<SeedState>(STATE_KEY);
const saveState = (s: SeedState) => kvs.set(STATE_KEY, s);
export const saveDemoState = saveState;

/** A 60 s lock so two clicks (or two people) can't create things twice. */
async function withLock<T>(fn: () => Promise<T>): Promise<T | 'busy'> {
  try {
    await kvs.set(LOCK_KEY, { at: new Date().toISOString() }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 60, unit: 'SECONDS' } });
  } catch (e) {
    const code = (e as { code?: string })?.code;
    const held = await kvs.get(LOCK_KEY);
    console.warn(JSON.stringify({ event: 'demo.lock', held: Boolean(held), code, error: String((e as Error)?.message ?? e).slice(0, 200) }));
    // Only a lock someone else holds blocks the user; any other storage error is logged and ignored.
    if (held) return 'busy';
  }
  try {
    return await fn();
  } finally {
    await kvs.delete(LOCK_KEY);
  }
}

export function toView(s: SeedState | undefined, viewer?: string): DemoView {
  if (!s) return { status: 'none', steps: STEPS.map((st) => ({ id: st.id, label: st.label, status: 'pending' })), progress: seedProgress(newSeedState('', false, new Date(0)), fixture), teammates: [], activeMs: 0 };
  return {
    status: s.status,
    project: s.project ? { key: s.project.key } : undefined,
    space: s.space ? { key: s.space.key } : undefined,
    steps: STEPS.map((st) => ({ id: st.id, label: st.label, status: s.steps[st.id]?.status ?? 'pending', detail: s.steps[st.id]?.detail, ms: s.steps[st.id]?.ms })),
    progress: seedProgress(s, fixture),
    teammates: s.teammates.map((t) => t.displayName),
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    activeMs: Object.values(s.steps).reduce((sum, r) => sum + (r?.ms ?? 0), 0),
    ...(viewer && s.createdBy !== viewer ? { ownedByOther: true } : {}),
  };
}

// ---------------------------------------------------------------- steps

async function stepProject(s: SeedState, me: string): Promise<StepRecord> {
  if (s.project) {
    const existing = await jira.getProject(s.project.id);
    if (existing.ok && existing.data) return done(`${s.project.key} already exists`);
    // The project was deleted outside Baton: start the Jira side again.
    s.project = undefined;
    s.issues = {};
    s.links = [];
    s.statuses = [];
    s.comments = {};
  }
  // A project in the Jira recycle bin isn't returned by GET but still holds its key and name, so a
  // key or name conflict on create moves on to PHX2, PHX3, ...
  const taken = new Set<string>();
  let key: string | null = fixture.project.key;
  let lastError = '';
  for (let attempt = 0; attempt < 6 && key; attempt++) {
    const p = await jira.getProject(key);
    if (!p.ok) return failed(`Couldn't check project key ${key} (${p.status}): ${p.error}`);
    if (p.data) {
      taken.add(key);
      key = chooseKey(fixture.project.key, taken);
      continue;
    }
    const base = { key, description: fixture.project.description, leadAccountId: me };
    let created = await jira.createProject({ ...base, name: key === fixture.project.key ? fixture.project.name : `${fixture.project.name} (${key})` });
    if (!created.ok && created.status === 400 && /projectKey|project key/i.test(created.error)) {
      lastError = created.error;
      taken.add(key);
      key = chooseKey(fixture.project.key, taken);
      continue;
    }
    if (!created.ok && created.status === 400 && /projectName|project name|\bname\b/i.test(created.error) && key === fixture.project.key) {
      created = await jira.createProject({ ...base, name: `${fixture.project.name} (${key})` });
    }
    if (!created.ok) {
      const hint = created.status === 401 || created.status === 403 ? ' Creating a project needs the Administer Jira permission.' : '';
      return failed(`Jira couldn't create the project (${created.status}): ${created.error}.${hint}`);
    }
    s.project = { id: String(created.data.id), key: created.data.key };
    await saveState(s); // before anything else, so a crash can't create a second project
    if (s.includeTeammates) {
      const users = await jira.assignableUsers(s.project.key);
      if (users.ok) s.teammates = pickTeammates(users.data, me);
    }
    return done(`${s.project.key} created${s.teammates.length ? `; some work goes to ${s.teammates.map((t) => t.displayName).join(', ')}` : '; all work assigned to you'}`);
  }
  return failed(`No free project key${lastError ? ` (last error: ${lastError})` : ''}.`);
}

async function createIssues(s: SeedState, me: string, wanted: SeedIssue[]): Promise<StepRecord> {
  if (!wanted.length) return done('Already created');
  // Recovery: work items created by an earlier call that ended before saving. Baton created the
  // project, so everything in it is ours; match on summary.
  const existing = await jira.searchIssues(`project = ${s.project!.id} ORDER BY created ASC`, ['summary'], 100);
  let adopted = 0;
  if (existing.ok) {
    for (const it of existing.data.issues) {
      const match = wanted.find((w) => !s.issues[w.id] && w.summary === it.fields.summary);
      if (match) {
        s.issues[match.id] = { id: it.id, key: it.key };
        adopted++;
      }
    }
  }
  const items = wanted.filter((w) => !s.issues[w.id]);
  if (!items.length) return done(`${adopted} found from an earlier run`);
  const project = await jira.getProject(s.project!.id);
  if (!project.ok || !project.data) return failed(`Couldn't read the project (${project.status})`);
  const typeIds = resolveIssueTypes(project.data.issueTypes ?? []);
  const neededTypes = [...new Set(items.map((i) => typeIds[i.type]))];
  if (neededTypes.some((t) => !t)) return failed(`The project is missing an issue type Baton needs (${items.map((i) => i.type).join(', ')}).`);
  const metaEntries = await Promise.all(
    neededTypes.map(async (typeId) => {
      const m = await jira.createMetaFields(s.project!.id, typeId!);
      const list = m.ok ? ((m.data.fields ?? m.data.results ?? []) as unknown as CreateMetaField[]) : [];
      return [typeId!, list] as const;
    }),
  );
  const meta = new Map(metaEntries);
  const now = new Date();
  let withParent = 0;
  // In fixture order; a child waits for the call after its parent's, so it can name the parent's key.
  for (const wave of creationWaves(items)) {
    const bodies = wave.map((issue) => {
      const issueTypeId = typeIds[issue.type]!;
      return { fields: buildIssueFields(issue, { projectId: s.project!.id, issueTypeId, me, teammates: s.teammates, created: s.issues, fields: meta.get(issueTypeId) ?? [], now, label: LABEL }) };
    });
    const res = await jira.bulkCreateIssues(bodies);
    if (!res.ok) return failed(`Jira couldn't create work items (${res.status}): ${res.error}`);
    const { created, failed: bad } = mapBulkResult(
      wave.map((i) => i.id),
      res.data as BulkCreateResponse,
    );
    Object.assign(s.issues, created);
    if (bad.length) return failed(`${bad.length} of ${wave.length} work items failed: ${bad.map((b) => `${b.fixtureId} ${b.message}`).join('; ')}`);
    withParent += bodies.filter((b) => b.fields.parent).length;
  }
  const needParent = items.filter((i) => i.parent).length;
  const parentNote = needParent ? (withParent === needParent ? ', each under its epic' : `; ${needParent - withParent} not linked to an epic (no parent field on the create screen)`) : '';
  return done(`${items.length} created${adopted ? `, ${adopted} found from an earlier run` : ''}${parentNote}`);
}

const ORDER = creationPlan(fixture.issues);
const stepEpics = (s: SeedState, me: string) => createIssues(s, me, ORDER.epics.filter((i) => !s.issues[i.id]));
const stepIssues = (s: SeedState, me: string) => createIssues(s, me, ORDER.rest.filter((i) => !s.issues[i.id]));

// Links and statuses are cosmetic: failures are reported but don't block the workspace.
async function stepLinks(s: SeedState): Promise<StepRecord> {
  const todo = fixture.links.filter((l) => !s.links.includes(l.id) && s.issues[l.from] && s.issues[l.to]);
  const errors: string[] = [];
  await inBatches(
    todo,
    3,
    async (l) => {
      const r = await jira.createIssueLink(l.type, s.issues[l.from].key, s.issues[l.to].key);
      if (r.ok) s.links.push(l.id);
      else errors.push(`${l.id}: ${r.status} ${r.error}`);
    },
    () => saveState(s),
  );
  return done(errors.length ? `${todo.length - errors.length} of ${todo.length} linked; ${errors.join('; ')}` : `${todo.length} linked`);
}

async function stepLinkDirection(s: SeedState): Promise<StepRecord> {
  const todo = fixture.links.filter((l) => s.links.includes(l.id) && s.issues[l.from] && s.issues[l.to]);
  let fixed = 0;
  let right = 0;
  const errors: string[] = [];
  await inBatches(
    todo,
    3,
    async (l) => {
      const from = s.issues[l.from].key;
      const to = s.issues[l.to].key;
      const issue = await jira.getIssue(from, ['issuelinks']);
      if (!issue.ok) return void errors.push(`${l.id}: ${issue.status} ${issue.error}`);
      const plan = linkRepair(issue.data.fields.issuelinks, l.type, to);
      for (const id of plan.deleteIds) {
        const del = await jira.deleteIssueLink(id);
        if (!del.ok) return void errors.push(`${l.id}: delete ${del.status} ${del.error}`);
      }
      if (plan.create) {
        const r = await jira.createIssueLink(l.type, from, to);
        if (!r.ok) return void errors.push(`${l.id}: ${r.status} ${r.error}`);
      }
      if (plan.deleteIds.length || plan.create) fixed++;
      else right++;
    },
    () => saveState(s),
  );
  const summary = `${fixed} fixed, ${right} already right`;
  return errors.length ? failed(`${summary}; ${errors.join('; ')}`) : done(summary);
}

async function stepStatuses(s: SeedState): Promise<StepRecord> {
  const todo = issuesNeedingStatus(fixture).filter((i) => !s.statuses.includes(i.id) && s.issues[i.id]);
  const errors: string[] = [];
  await inBatches(
    todo,
    5,
    async (issue) => {
      const key = s.issues[issue.id].key;
      const t = await jira.getTransitions(key);
      const id = t.ok ? pickTransition(t.data.transitions, issue.status) : null;
      if (!id) return void errors.push(`${key}: no transition to ${issue.status}`);
      const r = await jira.transitionIssue(key, id);
      if (r.ok) s.statuses.push(issue.id);
      else errors.push(`${key}: ${r.status} ${r.error}`);
    },
    () => saveState(s),
  );
  return done(errors.length ? `${todo.length - errors.length} of ${todo.length} moved; ${errors.slice(0, 3).join('; ')}` : `${todo.length} moved`);
}

async function stepComments(s: SeedState): Promise<StepRecord> {
  const todo = fixture.comments.filter((c) => !s.comments[c.id] && s.issues[c.issue]);
  const errors: string[] = [];
  await inBatches(
    todo,
    5,
    async (c) => {
      const r = await jira.addComment(s.issues[c.issue].key, adf(c.body));
      if (r.ok) s.comments[c.id] = r.data.id;
      else errors.push(`${c.id}: ${r.status} ${r.error}`);
    },
    () => saveState(s),
  );
  return errors.length ? failed(`${errors.length} comments failed: ${errors.slice(0, 3).join('; ')}`) : done(`${todo.length} added`);
}

async function stepSpace(s: SeedState): Promise<StepRecord> {
  const access = await conf.checkConfluenceAccess();
  if (access.access === 'not-connected') return skipped("Baton isn't connected to Confluence on this site, so the demo pages were skipped. Diagnostics explains how to connect it.");
  if (access.access !== 'ok') return failed(`Couldn't reach Confluence (${access.status}): ${access.message ?? ''}`);
  if (s.space) {
    const existing = await conf.getSpace(s.space.id);
    if (existing.ok) {
      if (!s.space.homepageId && existing.data.homepageId) s.space.homepageId = String(existing.data.homepageId);
      return done(`${s.space.key} already exists`);
    }
    s.space = undefined;
    s.pages = {};
  }
  const taken = new Set<string>();
  let key: string | null = fixture.space.key;
  let lastError = '';
  for (let attempt = 0; attempt < 6 && key; attempt++) {
    const sp = await conf.getSpaceByKey(key);
    if (!sp.ok) return failed(`Couldn't check space key ${key} (${sp.status}): ${sp.error}`);
    if (sp.data) {
      taken.add(key);
      key = chooseKey(fixture.space.key, taken, 255);
      continue;
    }
    const created = await conf.createSpace({ key, name: key === fixture.space.key ? fixture.space.name : `${fixture.space.name} (${key})`, description: fixture.space.description });
    if (!created.ok && created.status === 400 && /key/i.test(created.error)) {
      lastError = created.error;
      taken.add(key);
      key = chooseKey(fixture.space.key, taken, 255);
      continue;
    }
    if (!created.ok) {
      // Permission or availability problems won't fix themselves on retry: finish the workspace
      // without Confluence and say why. Anything else is a failure the user can retry.
      const msg = `Confluence couldn't create the space (${created.status}): ${created.error}.`;
      if ([401, 403].includes(created.status)) return skipped(`${msg} Creating a space needs the Confluence "Create spaces" permission. The Jira side of the demo works without it.`);
      if ([404, 405, 501].includes(created.status)) return skipped(`${msg} The Jira side of the demo works without it.`);
      return failed(msg);
    }
    s.space = { id: String(created.data.id), key: created.data.key, ...(created.data.homepageId ? { homepageId: String(created.data.homepageId) } : {}) };
    await saveState(s); // before anything else, so a crash can't create a second space
    return done(`${s.space.key} created`);
  }
  return failed(`No free space key${lastError ? ` (last error: ${lastError})` : ''}.`);
}

async function stepPages(s: SeedState): Promise<StepRecord> {
  if (s.steps.space?.status === 'skipped' || !s.space) return skipped('No Confluence space');
  if (!s.space.homepageId) {
    const sp = await conf.getSpace(s.space.id);
    if (sp.ok && sp.data.homepageId) s.space.homepageId = String(sp.data.homepageId);
  }
  // Recovery: pages created by an earlier call that ended before saving (titles are unique in a space).
  let adopted = 0;
  const inSpace = await conf.listSpacePages(s.space.id);
  if (inSpace.ok) {
    for (const p of fixture.pages) {
      const match = !s.pages[p.id] && inSpace.data.find((x) => x.title === p.title);
      if (match) {
        s.pages[p.id] = match.id;
        adopted++;
      }
    }
  }
  const todo = fixture.pages.filter((p) => !s.pages[p.id]);
  const errors: string[] = [];
  await inBatches(
    todo,
    4,
    async (p) => {
      const r = await conf.createPage({ spaceId: s.space!.id, title: p.title, storageHtml: p.body, parentId: s.space!.homepageId });
      if (r.ok) s.pages[p.id] = String(r.data.id);
      else errors.push(`${p.id}: ${r.status} ${r.error}`);
    },
    () => saveState(s),
  );
  const note = adopted ? `, ${adopted} found from an earlier run` : '';
  return errors.length ? failed(`${errors.length} pages failed: ${errors.slice(0, 3).join('; ')}`) : done(`${todo.length} created${note}`);
}

const STEP_FNS: Record<StepId, (s: SeedState, me: string) => Promise<StepRecord>> = {
  project: stepProject,
  epics: stepEpics,
  issues: stepIssues,
  links: stepLinks,
  linkDirection: stepLinkDirection,
  statuses: stepStatuses,
  comments: stepComments,
  space: stepSpace,
  pages: stepPages,
};

// ---------------------------------------------------------------- entry points

export async function getDemoWorkspace(viewer: string): Promise<DemoView> {
  return toView(await loadState(), viewer);
}

const NOT_OWNER = "Someone else created this demo workspace, so only they can continue or remove it.";

/** Runs the next unfinished step. When everything is done it changes nothing (re-running is a no-op). */
export async function runNextStep(me: string, includeTeammates: boolean): Promise<DemoStepResult | { error: string }> {
  const result = await withLock(async (): Promise<DemoStepResult | { error: string }> => {
    const s = (await loadState()) ?? newSeedState(me, includeTeammates, new Date());
    if (s.createdBy !== me) return { error: NOT_OWNER };
    const step = nextStep(s);
    if (!step) {
      console.log(JSON.stringify({ event: 'demo.noop', project: s.project?.key, space: s.space?.key, progress: seedProgress(s, fixture) }));
      return { done: true, ran: null, view: toView(s, me) };
    }
    const started = Date.now();
    let rec: StepRecord;
    try {
      rec = await STEP_FNS[step](s, me);
    } catch (e) {
      rec = failed(String((e as Error)?.message ?? e));
    }
    rec.ms = Date.now() - started;
    s.steps[step] = rec;
    if (!nextStep(s)) {
      s.status = 'complete';
      s.finishedAt = new Date().toISOString();
    }
    await saveState(s);
    console.log(JSON.stringify({ event: 'demo.step', step, status: rec.status, ms: rec.ms, detail: rec.detail?.slice(0, 300) }));
    return { done: s.status === 'complete', ran: { step, ...rec }, view: toView(s, me) };
  });
  return result === 'busy' ? { done: false, ran: null, busy: true, view: toView(await loadState(), me) } : result;
}

/** Jira project → recycle bin. Confluence space → deleted only if it holds nothing but Baton's pages. */
export async function removeDemoWorkspace(me: string): Promise<DemoRemoveResult> {
  const result = await withLock(async (): Promise<DemoRemoveResult> => {
    const s = await loadState();
    if (!s) return { ok: true, results: ['There is no demo workspace to remove.'] };
    if (s.createdBy !== me) return { ok: false, results: [NOT_OWNER] };
    const results: string[] = [];
    let ok = true;
    if (s.project) {
      const r = await jira.deleteProject(s.project.id);
      if (r.ok || r.status === 404) {
        results.push(`Moved Jira project ${s.project.key} to the Jira recycle bin, where a Jira admin can restore it.`);
        s.project = undefined;
      } else {
        ok = false;
        results.push(`Couldn't delete Jira project ${s.project.key} (${r.status}): ${r.error}${r.status === 403 ? ' Deleting a project needs the Administer Jira permission.' : ''}`);
      }
    }
    if (s.space) {
      if (!s.space.homepageId) {
        const sp = await conf.getSpace(s.space.id);
        if (sp.ok && sp.data.homepageId) s.space.homepageId = String(sp.data.homepageId);
      }
      const ids = await conf.listSpacePageIds(s.space.id);
      if (!ids.ok && ids.status === 404) {
        results.push(`Confluence space ${s.space.key} was already gone.`);
        s.space = undefined;
      } else if (!ids.ok) {
        ok = false;
        results.push(`Couldn't read Confluence space ${s.space.key} (${ids.status}): ${ids.error}`);
      } else {
        const { safe, foreign } = spaceSafeToDelete(ids.data, s);
        if (safe) {
          const d = await conf.deleteSpacePermanently(s.space.key);
          if (d.ok) {
            results.push(`Deleting Confluence space ${s.space.key}. This finishes in the background.`);
            s.space = undefined;
          } else {
            ok = false;
            results.push(`Couldn't delete Confluence space ${s.space.key} (${d.status}): ${d.error}`);
          }
        } else {
          results.push(`Kept Confluence space ${s.space.key}: it has ${foreign} page(s) Baton didn't create. Delete it in Confluence if you no longer need it.`);
          s.space = undefined;
        }
      }
    }
    if (ok) await kvs.delete(STATE_KEY);
    else await saveState(s);
    console.log(JSON.stringify({ event: 'demo.remove', ok, results }));
    return { ok, results };
  });
  return result === 'busy' ? { ok: false, busy: true, results: ['Another demo workspace action is running. Try again in a minute.'] } : result;
}

/** For diagnostics: the stored state, if any. */
export const loadDemoState = loadState;
