// Running a reviewed handoff, as the user (Phase 6). This is the only place Baton changes Jira or
// Confluence for a handoff, and it's only reached from the Baton UI after the person confirmed the
// exact changes (CLAUDE.md: never from an agent or MCP tool).
//
// Each step call runs what fits in the resolver's time limit and saves progress; the page calls again
// until nothing is pending. Every step can run again safely:
// - the assignee is read just before each change, so work already moved (or taken by someone else)
//   is left alone;
// - comments, the Handoff work item and the page carry a reference line (`markerText`), and are
//   looked for before anything is created, so a step that died half-way never posts twice.

import {
  changedNote,
  classifyAssignee,
  contentFor,
  defaultProject,
  defaultSpace,
  executionCounts,
  executionState,
  markerText,
  newExecution,
  nextStep,
  originOf,
  pickTrackerType,
  planItems,
  replayAll,
  retryFailed,
  type AuditEntry,
  type Execution,
  type ItemTask,
} from '../core/execute';
import { upgradePack, type HandoffRecord, type Person } from '../core/handoff';
import { commentAdf, pageStorage, trackerAdf } from '../core/handoverContent';
import { mapLimit } from '../core/concurrency';
import { isIssueKey, jiraPerson, keysJql } from '../core/jiraParse';
import { confluenceAccess } from '../core/rest';
import { adfSignature, adfToText, storageToText } from '../core/text';
import * as conf from '../confluence/rest';
import * as jira from '../jira/rest';
import type { HandOverPreview, HandoffPanel, HandoffView } from '../shared/defs';
import { getHandoff, NotFound, ownRecord } from './build';
import { appendAudit, getExecution, getPack, getRecord, getReview, putExecution, putRecord, releaseRunLock, takeRunLock } from './store';

/** Issue property on the Handoff work item: ids only (anyone who can see the issue can read it). */
export const HANDOFF_PROPERTY = 'baton-handoff';
/** Leaves room in the 25 s resolver limit for the last batch and the saves. */
const BUDGET_MS = 13_000;

const message = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 300);
const log = (event: string, data: Record<string, unknown>) => console.log(JSON.stringify({ event, ...data }));

/** Successors as Jira knows them (active people the viewer can see), with Jira's display names. */
async function activePeople(ids: readonly string[]): Promise<Map<string, Person>> {
  const out = new Map<string, Person>();
  for (let i = 0; i < ids.length; i += 50) {
    const r = await jira.bulkUsers(ids.slice(i, i + 50));
    if (!r.ok) throw new Error(`User lookup failed (${r.status}): ${r.error}`);
    for (const u of r.data.values) if (u.active && u.accountType === 'atlassian') out.set(u.accountId, { accountId: u.accountId, name: u.displayName });
  }
  return out;
}

/** Who each work item is assigned to now. Keys missing from the map weren't found. */
async function assignees(keys: readonly string[]): Promise<Map<string, Person | null>> {
  const out = new Map<string, Person | null>();
  for (let i = 0; i < keys.length; i += 50) {
    const r = await jira.searchIssues(keysJql(keys.slice(i, i + 50)), ['assignee'], 50);
    if (!r.ok) throw new Error(`Couldn't read the work items (${r.status}): ${r.error}`);
    for (const issue of r.data.issues) out.set(issue.key, jiraPerson(issue.fields.assignee) ?? null);
  }
  return out;
}

interface Prepared {
  rec: HandoffRecord;
  items: ItemTask[];
  current: Map<string, Person | null>;
  content: ReturnType<typeof contentFor>;
}

/** The reviewed pack as changes, checked against Jira as it is now. Used by the preview and again on start. */
async function prepare(viewer: string, id: string): Promise<Prepared | { error: string }> {
  const rec = await ownRecord(viewer, id);
  if (rec.status === 'handing-over' || rec.status === 'handed-over') return { error: 'This handoff has already run.' };
  if (rec.status !== 'ready') return { error: 'This pack is not ready yet.' };
  const [stored, review] = await Promise.all([getPack(id), getReview(id)]);
  if (!stored) return { error: "This pack's data is missing. Rebuild it." };
  const pack = upgradePack(stored);
  if (pack.ai?.status === 'pending') return { error: 'Wait for the summary and decisions to finish, so they can be passed on.' };

  const items = planItems(pack, review);
  const ids = [...new Set(items.flatMap((t) => (t.successor ? [t.successor.accountId] : [])))];
  const keys = items.filter((t) => t.action === 'reassign' && t.key && isIssueKey(t.key)).map((t) => t.key!);
  const [people, current] = await Promise.all([activePeople(ids), assignees(keys)]);

  for (const t of items) {
    if (t.successor) {
      const p = people.get(t.successor.accountId);
      if (!p) {
        t.note = `${t.successor.name} isn't an active person you can see in Jira, so this is listed as needing an owner.`;
        t.successor = null;
        t.reasons = [];
        if (t.action !== 'list') t.action = 'unowned';
        t.status = 'skipped';
        continue;
      }
      t.successor = p; // Jira's name, not the one the page sent
    }
    if (t.action !== 'reassign') continue;
    if (!current.has(t.key!)) {
      Object.assign(t, { action: 'changed', status: 'skipped', note: `${t.key} can't be found: it may have moved or been deleted.` });
      continue;
    }
    const now = current.get(t.key!) ?? null;
    t.action = classifyAssignee(now, rec.subjectId, t.successor);
    if (t.action === 'changed') Object.assign(t, { status: 'skipped', note: changedNote(now) });
    if (t.action === 'already') t.note = `Already assigned to ${t.successor!.name}: they get the comment only.`;
  }
  return { rec, items, current, content: contentFor(pack, review, items) };
}

export async function confluenceSpaces(): Promise<HandOverPreview['confluence']> {
  const access = await conf.checkConfluenceAccess();
  if (access.access !== 'ok') return { access: access.access, spaces: [], ...(access.message ? { message: access.message } : {}) };
  const r = await conf.listSpaces(50);
  if (!r.ok) return { access: 'error', spaces: [], message: r.error };
  const spaces = r.data.results.filter((s) => s.status === 'current' && s.type !== 'personal').map((s) => ({ id: String(s.id), key: s.key, name: s.name }));
  return { access: 'ok', spaces };
}

const NOT_CONNECTED = "Baton isn't connected to Confluence on this site, so the Handoff work item holds the whole handover.";
const PAGE_DECLINED = 'No handover page was chosen, so the Handoff work item holds the whole handover.';

/** Exactly what will change, for the confirmation dialog. Changes nothing. */
export async function previewHandOver(viewer: string, id: string): Promise<HandOverPreview | { error: string }> {
  const prep = await prepare(viewer, id);
  if ('error' in prep) return prep;
  const [me, projects, confluence] = await Promise.all([jira.getMyself(), jira.creatableProjects(), confluenceSpaces()]);
  if (!projects.ok) return { error: `Couldn't list your Jira projects (${projects.status}): ${projects.error}` };
  const projectList = projects.data.values.filter((p) => !p.archived).map((p) => ({ id: String(p.id), key: p.key, name: p.name }));
  const by: Person = { accountId: viewer, name: me.ok ? me.data.displayName : 'You' };
  const subject = { accountId: prep.rec.subjectId, name: prep.rec.subjectName };
  const sample = prep.items.find((t) => t.action === 'reassign' || t.action === 'already');
  const draft = newExecution({ handoffId: id, by, subject, reason: prep.rec.reason, ...(prep.rec.lastDay ? { lastDay: prep.rec.lastDay } : {}), now: new Date(), project: projectList[0] ?? { id: '', key: '', name: '' }, space: null, items: prep.items, content: prep.content });
  const count = (a: ItemTask['action']) => prep.items.filter((t) => t.action === a).length;
  const blockers: string[] = [];
  if (!projectList.length) blockers.push("You can't create work items in any Jira project, so Baton has nowhere to track this handoff.");
  if (!prep.items.length) blockers.push('Nothing is included in this handoff.');
  return {
    by,
    subject,
    items: prep.items.map((t) => ({
      itemId: t.itemId,
      section: t.section,
      typeLabel: t.typeLabel,
      title: t.title,
      ...(t.key ? { key: t.key } : {}),
      ...(t.url ? { url: t.url } : {}),
      successor: t.successor,
      ...(t.key && prep.current.has(t.key) ? { current: prep.current.get(t.key) ?? null } : {}),
      action: t.action,
      ...(t.note ? { note: t.note } : {}),
    })),
    counts: {
      reassign: count('reassign'),
      already: count('already'),
      changed: count('changed'),
      unowned: count('unowned'),
      list: count('list'),
      people: new Set(prep.items.filter((t) => t.action === 'reassign').map((t) => t.successor!.accountId)).size,
    },
    projects: projectList,
    ...(defaultProject(prep.items, projectList) ? { defaultProjectId: defaultProject(prep.items, projectList)!.id } : {}),
    confluence: { ...confluence, ...(defaultSpace(prep.items, confluence.spaces) ? { defaultSpaceId: defaultSpace(prep.items, confluence.spaces)!.id } : {}) },
    trackerSummary: draft.tracker.summary,
    pageTitle: draft.page.title,
    decisions: prep.content.decisions.length,
    risks: prep.content.risks.length,
    ...(sample ? { comment: { key: sample.key!, text: adfToText(commentAdf(draft, sample)) } } : {}),
    blockers,
  };
}

/** Saves the confirmed plan and marks the handoff as running. The page then calls `runHandOverStep`. */
export async function startHandOver(viewer: string, id: string, choice: { projectId?: unknown; spaceId?: unknown }): Promise<HandoffView | { error: string }> {
  if (!(await takeRunLock(id))) return { error: 'This handoff is already starting. Try again in a moment.' };
  try {
    const prep = await prepare(viewer, id);
    if ('error' in prep) return prep;
    const [me, projects] = await Promise.all([jira.getMyself(), jira.creatableProjects()]);
    if (!projects.ok) return { error: `Couldn't list your Jira projects (${projects.status}): ${projects.error}` };
    const project = projects.data.values.find((p) => String(p.id) === choice.projectId && !p.archived);
    if (!project) return { error: 'Choose a project you can create work items in.' };

    let space: { id: string; key: string; name: string } | null = null;
    let noPageNote: string | undefined;
    if (choice.spaceId === null || choice.spaceId === undefined) {
      noPageNote = (await conf.checkConfluenceAccess()).access === 'not-connected' ? NOT_CONNECTED : PAGE_DECLINED;
    } else {
      const confluence = await confluenceSpaces();
      if (confluence.access === 'not-connected') noPageNote = NOT_CONNECTED;
      else {
        space = confluence.spaces.find((s) => s.id === choice.spaceId) ?? null;
        if (!space) return { error: confluence.access === 'ok' ? 'Choose a Confluence space you can see.' : `Couldn't reach Confluence: ${confluence.message ?? confluence.access}` };
      }
    }

    const now = new Date();
    const exec = newExecution({
      handoffId: id,
      by: { accountId: viewer, name: me.ok ? me.data.displayName : 'You' },
      subject: { accountId: prep.rec.subjectId, name: prep.rec.subjectName },
      reason: prep.rec.reason,
      ...(prep.rec.lastDay ? { lastDay: prep.rec.lastDay } : {}),
      now,
      project: { id: String(project.id), key: project.key, name: project.name },
      space,
      ...(noPageNote ? { noPageNote } : {}),
      items: prep.items,
      content: prep.content,
    });
    await putExecution(id, exec);
    const c = executionCounts(exec);
    const rec = prep.rec;
    rec.status = 'handing-over';
    if (rec.summary) rec.summary.execution = { state: 'running', reassigned: 0, commented: 0, failed: 0 };
    rec.updatedAt = now.toISOString();
    await putRecord(id, rec);
    const runs = exec.items.filter((t) => t.status === 'pending').length;
    await appendAudit(id, [
      {
        at: now.toISOString(),
        by: viewer,
        action: 'run.start',
        target: `${c.items} item${c.items === 1 ? '' : 's'}`,
        ok: true,
        detail: `${runs} work item${runs === 1 ? '' : 's'} to change; Handoff work item in ${project.key}; ${space ? `handover page in ${space.key}` : 'no handover page'}`,
      },
    ]);
    log('handoff.run.start', {
      id,
      items: c.items,
      reassign: exec.items.filter((t) => t.action === 'reassign').length,
      already: exec.items.filter((t) => t.action === 'already').length,
      changed: exec.items.filter((t) => t.action === 'changed').length,
      unowned: c.unowned,
      listed: c.listed,
      decisions: exec.decisions.length,
      project: project.key,
      page: Boolean(space),
    });
  } finally {
    await releaseRunLock(id);
  }
  return getHandoff(viewer, id);
}

/** Runs what fits in one call. `busy`: another call is running this handoff; try again shortly. */
export async function runHandOverStep(viewer: string, id: string): Promise<(HandoffView & { busy?: boolean }) | { error: string }> {
  const rec = await ownRecord(viewer, id);
  if (rec.status !== 'handing-over') return getHandoff(viewer, id);
  if (!(await takeRunLock(id))) return { ...(await getHandoff(viewer, id)), busy: true };
  const started = Date.now();
  const audit: AuditEntry[] = [];
  try {
    const exec = await getExecution(id);
    if (!exec) throw new NotFound("This handoff's run data is missing.");
    // Links people open are built on the site's own address, read fresh each call (this also
    // replaces an api.atlassian.com address saved by 9.14.0).
    const site = (await siteUrl()) ?? originOf(exec.siteUrl);
    if (site) exec.siteUrl = site;
    else delete exec.siteUrl;
    for (let step = nextStep(exec); step && Date.now() - started < BUDGET_MS; step = nextStep(exec)) {
      const t0 = Date.now();
      if (step.kind === 'tracker') await runTracker(exec, audit);
      else if (step.kind === 'page') await runPage(exec, audit);
      else if (step.kind === 'items') await mapLimit(step.indexes, 3, (i) => runItem(exec, exec.items[i], audit));
      else await runFinish(exec, audit);
      exec.updatedAt = new Date().toISOString();
      await putExecution(id, exec);
      log('handoff.run.step', { id, kind: step.kind, ...(step.kind === 'items' ? { n: step.indexes.length } : {}), ms: Date.now() - t0, site: Boolean(exec.siteUrl) });
    }
    const state = executionState(exec);
    const c = executionCounts(exec);
    if (rec.summary) rec.summary.execution = { state, reassigned: c.reassigned, commented: c.commented, failed: c.failed, ...(exec.tracker.key ? { trackerKey: exec.tracker.key } : {}), ...(exec.finishedAt ? { finishedAt: exec.finishedAt } : {}) };
    if (state !== 'running') {
      rec.status = 'handed-over';
      log('handoff.run.done', { id, state, ms: Date.parse(exec.updatedAt) - Date.parse(exec.startedAt), ...c, tracker: exec.tracker.status, page: exec.page.status, finish: exec.finish.status });
    }
    rec.updatedAt = new Date().toISOString();
    await putRecord(id, rec);
  } finally {
    await appendAudit(id, audit).catch((e) => console.error(JSON.stringify({ event: 'handoff.audit.failed', id, entries: audit.length, error: message(e) })));
    await releaseRunLock(id);
  }
  return getHandoff(viewer, id);
}

/** Puts failed steps back in the queue. */
export async function retryHandOver(viewer: string, id: string): Promise<HandoffView | { error: string }> {
  const rec = await ownRecord(viewer, id);
  if (rec.status !== 'handed-over') return { error: rec.status === 'handing-over' ? 'This handoff is still running.' : 'This handoff hasn’t run yet.' };
  if (!(await takeRunLock(id))) return { error: 'This handoff is busy. Try again in a moment.' };
  try {
    const exec = await getExecution(id);
    if (!exec) return { error: "This handoff's run data is missing." };
    const n = retryFailed(exec, new Date());
    if (!n) return { error: 'Nothing failed, so there is nothing to retry.' };
    await putExecution(id, exec);
    rec.status = 'handing-over';
    rec.updatedAt = new Date().toISOString();
    await putRecord(id, rec);
    await appendAudit(id, [{ at: rec.updatedAt, by: viewer, action: 'run.retry', target: `${n} step${n === 1 ? '' : 's'}`, ok: true }]);
    log('handoff.run.retry', { id, steps: n });
  } finally {
    await releaseRunLock(id);
  }
  return getHandoff(viewer, id);
}

/** Development check (resolver allows it outside production only): runs every step again from scratch. */
export async function replayHandOver(viewer: string, id: string): Promise<HandoffView | { error: string }> {
  const rec = await ownRecord(viewer, id);
  if (rec.status !== 'handed-over') return { error: 'Run it again once it has finished.' };
  if (!(await takeRunLock(id))) return { error: 'This handoff is busy. Try again in a moment.' };
  try {
    const exec = await getExecution(id);
    if (!exec) return { error: "This handoff's run data is missing." };
    const n = replayAll(exec, new Date());
    await putExecution(id, exec);
    rec.status = 'handing-over';
    rec.updatedAt = exec.updatedAt;
    await putRecord(id, rec);
    await appendAudit(id, [{ at: rec.updatedAt, by: viewer, action: 'run.retry', target: `${n} steps`, ok: true, detail: 'Development check: every step runs again as if it had stopped before saving. Nothing should be made twice.' }]);
    log('handoff.run.replay', { id, steps: n });
  } finally {
    await releaseRunLock(id);
  }
  return getHandoff(viewer, id);
}

// ---- Steps ----

/** `how`: for logs, whether something was made, found again, kept or updated (re-run checks need it). */
type How = 'created' | 'found' | 'posted' | 'kept' | 'updated';

function entry(exec: Execution, action: AuditEntry['action'], target: string, ok: boolean, more: Partial<AuditEntry> = {}, how?: How): AuditEntry {
  const e: AuditEntry = { at: new Date().toISOString(), by: exec.by.accountId, action, target, ok, ...more };
  // Logs carry keys and outcomes only, never names.
  log('handoff.audit', { id: exec.handoffId, action, target: action.startsWith('page') ? 'page' : target, ok, ...(how ? { how } : {}), ...(ok ? {} : { error: e.detail }) });
  return e;
}

/** A Handoff work item this run already created (a step that died before saving it). */
async function findTracker(exec: Execution): Promise<{ key: string; id: string } | null> {
  const jql = `project = ${exec.tracker.project.id} AND reporter = currentUser() AND created >= -2d ORDER BY created DESC`;
  const r = await jira.searchIssues(jql, ['summary', 'description'], 20);
  if (!r.ok) return null;
  const hit = r.data.issues.find((i) => i.fields.summary === exec.tracker.summary && adfToText(i.fields.description).includes(markerText(exec.ref)));
  return hit ? { key: hit.key, id: hit.id } : null;
}

async function runTracker(exec: Execution, audit: AuditEntry[]): Promise<void> {
  const t = exec.tracker;
  t.attempts++;
  try {
    if (!t.key) {
      const found = await findTracker(exec);
      if (found) {
        Object.assign(t, found);
        audit.push(entry(exec, 'tracker.create', found.key, true, { detail: 'Found the one an earlier attempt created' }, 'found'));
      }
    }
    if (!t.key) {
      const project = await jira.getProject(t.project.id);
      if (!project.ok || !project.data) throw new Error(`Couldn't read project ${t.project.key}${project.ok ? '' : ` (${project.status}): ${project.error}`}`);
      const type = pickTrackerType(project.data.issueTypes ?? []);
      if (!type) throw new Error(`${t.project.key} has no work type Baton can use for the Handoff work item.`);
      const fields: Record<string, unknown> = { project: { id: t.project.id }, issuetype: { id: type.id }, summary: t.summary, description: trackerAdf(exec) };
      let r = await jira.createIssue(fields);
      if (!r.ok && r.status === 400 && /description/i.test(r.error)) {
        delete fields.description;
        r = await jira.createIssue(fields);
      }
      if (!r.ok) throw new Error(`Jira didn't create the Handoff work item (${r.status}): ${r.error}`);
      Object.assign(t, { key: r.data.key, id: r.data.id });
      if (exec.siteUrl) t.url = `${exec.siteUrl}/browse/${t.key}`;
      audit.push(entry(exec, 'tracker.create', r.data.key, true, { ...(t.url ? { url: t.url } : {}), detail: `${type.name} in ${t.project.name}` }, 'created'));
    }
    if (exec.siteUrl) t.url = `${exec.siteUrl}/browse/${t.key}`;
    const p = await jira.setIssueProperty(t.key!, HANDOFF_PROPERTY, { handoffId: exec.handoffId, ref: exec.ref });
    if (!p.ok) audit.push(entry(exec, 'tracker.update', t.key!, false, { detail: `Couldn't link it to this handoff, so the Baton panel won't show on it (${p.status}): ${p.error}` }));
    t.status = 'done';
    delete t.error;
  } catch (e) {
    t.status = 'failed';
    t.error = message(e);
    audit.push(entry(exec, 'tracker.create', t.project.key, false, { detail: t.error }));
  }
}

/** The page's address on the site (`_links.webui` is relative to the site's /wiki). */
function pageUrl(exec: Execution, p: { _links?: { webui?: string; base?: string } }): string | undefined {
  const site = exec.siteUrl ?? originOf(p._links?.base);
  return p._links?.webui?.startsWith('/') && site ? `${site}/wiki${p._links.webui}` : undefined;
}

/** The site's address for links people open (never the API gateway; see `originOf`). */
export async function siteUrl(): Promise<string | undefined> {
  const r = await jira.serverInfo();
  return r.ok ? originOf(r.data.baseUrl) : undefined;
}

async function runPage(exec: Execution, audit: AuditEntry[]): Promise<void> {
  const pg = exec.page;
  pg.attempts++;
  try {
    const space = pg.space!;
    if (!pg.id) {
      const found = await conf.pagesByTitle(space.id, pg.title);
      const mine = found.ok ? found.data.results.find((p) => storageToText(p.body?.storage?.value ?? '').includes(markerText(exec.ref))) : undefined;
      if (mine) Object.assign(pg, { id: String(mine.id), version: mine.version?.number ?? 1, url: pageUrl(exec, mine) });
    }
    const html = pageStorage(exec);
    if (pg.id) {
      const r = await conf.updatePage({ id: pg.id, title: pg.title, storageHtml: html, version: (pg.version ?? 1) + 1 });
      if (!r.ok) throw new Error(`Confluence didn't update the handover page (${r.status}): ${r.error}`);
      pg.version = r.data.version?.number ?? (pg.version ?? 1) + 1;
      pg.url = pageUrl(exec, r.data) ?? pg.url;
      audit.push(entry(exec, 'page.update', pg.title, true, { ...(pg.url ? { url: pg.url } : {}), detail: `In ${space.name}` }));
    } else {
      let r = await conf.createPage({ spaceId: space.id, title: pg.title, storageHtml: html });
      if (!r.ok && r.status === 400 && /title/i.test(r.error)) {
        // Another page already has this title (an earlier handoff the same day): keep ours distinct.
        pg.title = `${pg.title} (${exec.ref})`;
        r = await conf.createPage({ spaceId: space.id, title: pg.title, storageHtml: pageStorage(exec) });
      }
      if (!r.ok) {
        if (confluenceAccess(r.status, r.rawText) === 'not-connected') {
          Object.assign(pg, { status: 'skipped', note: NOT_CONNECTED });
          audit.push(entry(exec, 'page.create', pg.title, false, { detail: NOT_CONNECTED }));
          return;
        }
        throw new Error(`Confluence didn't create the handover page (${r.status}): ${r.error}`);
      }
      Object.assign(pg, { id: String(r.data.id), version: r.data.version?.number ?? 1, url: pageUrl(exec, r.data) });
      audit.push(entry(exec, 'page.create', pg.title, true, { ...(pg.url ? { url: pg.url } : {}), detail: `In ${space.name}` }));
    }
    pg.status = 'done';
    delete pg.error;
  } catch (e) {
    pg.status = 'failed';
    pg.error = message(e);
    audit.push(entry(exec, 'page.create', pg.title, false, { detail: pg.error }));
  }
}

/** A comment this handoff already posted on the work item (by the same person, with the reference line). */
async function findComment(key: string, exec: Execution): Promise<{ id: string; body: unknown } | null> {
  const r = await jira.getComments(key, 50);
  if (!r.ok) throw new Error(`Couldn't read the comments on ${key} (${r.status}): ${r.error}`);
  const marker = markerText(exec.ref);
  for (const raw of r.data.comments) {
    const c = raw as { id?: string; author?: { accountId?: string }; body?: unknown };
    if (c.id && c.author?.accountId === exec.by.accountId && adfToText(c.body).includes(marker)) return { id: c.id, body: c.body };
  }
  return null;
}

async function runItem(exec: Execution, task: ItemTask, audit: AuditEntry[]): Promise<void> {
  task.attempts++;
  const key = task.key!;
  const successor = task.successor!;
  let stage: 'reassign' | 'comment' = 'reassign';
  try {
    const issue = await jira.getIssue(key, ['assignee']);
    if (!issue.ok) throw new Error(issue.status === 404 ? `${key} can't be found: it may have moved or been deleted.` : `Couldn't read ${key} (${issue.status}): ${issue.error}`);
    const current = jiraPerson(issue.data.fields.assignee) ?? null;
    const action = classifyAssignee(current, exec.subject.accountId, successor);
    if (action === 'changed') {
      Object.assign(task, { action: 'changed', status: 'skipped', note: changedNote(current) });
      audit.push(entry(exec, 'item.skip', key, true, { ...(current ? { before: current.name } : {}), detail: task.note }));
      return;
    }
    if (action === 'reassign') {
      const r = await jira.assignIssue(key, successor.accountId);
      if (!r.ok) throw new Error(`Jira didn't reassign ${key} (${r.status}): ${r.error}`);
      task.assignee = { before: current, after: successor };
      audit.push(entry(exec, 'item.reassign', key, true, { ...(task.url ? { url: task.url } : {}), before: current?.name ?? 'Unassigned', after: successor.name }));
    } else if (!task.assignee) {
      task.assignee = { before: current, after: current };
    }

    stage = 'comment';
    if (!task.commentId) {
      const existing = await findComment(key, exec);
      const body = commentAdf(exec, task);
      if (existing) {
        // Never a second comment. If the one there reads differently (e.g. a link was wrong), bring it
        // up to date without notifying watchers again.
        if (adfSignature(existing.body) !== adfSignature(body)) {
          let u = await jira.updateComment(key, existing.id, body, false);
          if (!u.ok && (u.status === 400 || u.status === 403)) {
            // Not documented as admin-only, but issue edits are: fall back to Jira's default (notify).
            log('handoff.comment.quietRejected', { id: exec.handoffId, key, status: u.status });
            u = await jira.updateComment(key, existing.id, body, true);
          }
          if (!u.ok) throw new Error(`Jira didn't update the earlier comment on ${key} (${u.status}): ${u.error}`);
          audit.push(entry(exec, 'item.comment', key, true, { ...(task.url ? { url: task.url } : {}), detail: 'Updated the comment an earlier attempt posted, which was out of date' }, 'updated'));
        } else audit.push(entry(exec, 'item.comment', key, true, { detail: 'Kept the comment an earlier attempt posted' }, 'kept'));
        Object.assign(task, { commentId: existing.id, commentKept: true });
      } else {
        const c = await jira.addComment(key, body, [{ key: HANDOFF_PROPERTY, value: { handoffId: exec.handoffId, ref: exec.ref } }]);
        if (!c.ok) throw new Error(`Jira didn't add the comment on ${key} (${c.status}): ${c.error}`);
        task.commentId = c.data.id;
        audit.push(entry(exec, 'item.comment', key, true, { ...(task.url ? { url: task.url } : {}), detail: `For ${successor.name}` }, 'posted'));
      }
    }
    task.status = 'done';
    delete task.error;
  } catch (e) {
    task.status = 'failed';
    const moved = task.assignee && task.assignee.before?.accountId !== task.assignee.after?.accountId;
    task.error = stage === 'comment' && moved ? `Reassigned, but the comment failed: ${message(e)}` : message(e);
    audit.push(entry(exec, stage === 'comment' ? 'item.comment' : 'item.reassign', key, false, { detail: task.error }));
  }
}

async function runFinish(exec: Execution, audit: AuditEntry[]): Promise<void> {
  const f = exec.finish;
  f.attempts++;
  if (exec.tracker.status !== 'done' || !exec.tracker.key) {
    Object.assign(f, { status: 'failed', error: "The Handoff work item wasn't created, so it couldn't be updated with the results." });
    return;
  }
  exec.finishedAt = new Date().toISOString();
  const r = await jira.editIssue(exec.tracker.key, { description: trackerAdf(exec, true) });
  if (!r.ok) {
    Object.assign(f, { status: 'failed', error: `Jira didn't update ${exec.tracker.key} (${r.status}): ${r.error}` });
    audit.push(entry(exec, 'tracker.update', exec.tracker.key, false, { detail: f.error }));
    return;
  }
  f.status = 'done';
  delete f.error;
  const c = executionCounts(exec);
  audit.push(entry(exec, 'tracker.update', exec.tracker.key, true, { ...(exec.tracker.url ? { url: exec.tracker.url } : {}), detail: `Results added: ${c.reassigned} reassigned, ${c.commented} comments${c.failed ? `, ${c.failed} not done` : ''}` }));
}

// ---- Issue panel ----

/** What the Baton panel shows on a Handoff work item. The full detail is only for the person who ran it. */
export async function handoffPanel(viewer: string, issueKey: string): Promise<HandoffPanel> {
  if (!isIssueKey(issueKey)) return { kind: 'none' };
  const prop = await jira.getIssueProperty<{ handoffId?: string }>(issueKey, HANDOFF_PROPERTY);
  if (!prop.ok) return { kind: 'error', message: `Couldn't read this work item (${prop.status}).` };
  const handoffId = prop.data?.handoffId;
  if (typeof handoffId !== 'string' || !handoffId) return { kind: 'none' };
  const [rec, exec] = await Promise.all([getRecord(handoffId), getExecution(handoffId)]);
  if (!rec || !exec) return { kind: 'missing' };
  const own = rec.createdBy === viewer;
  const counts = executionCounts(exec);
  // Items handed to the viewer: the same list the work item's description already shows them.
  const yours = exec.items.filter((t) => t.successor?.accountId === viewer && t.action !== 'changed').map((t) => ({ title: t.title, typeLabel: t.typeLabel, ...(t.key ? { key: t.key } : {}), ...(t.url ? { url: t.url } : {}) }));
  return {
    kind: 'handoff',
    own,
    id: handoffId,
    subject: exec.subject,
    by: exec.by,
    reason: exec.reason,
    ...(exec.lastDay ? { lastDay: exec.lastDay } : {}),
    status: rec.status,
    state: executionState(exec),
    counts,
    ...(exec.page.url ? { page: { title: exec.page.title, url: exec.page.url } } : {}),
    ...(exec.finishedAt ? { finishedAt: exec.finishedAt } : {}),
    failed: own ? exec.items.filter((t) => t.status === 'failed').map((t) => ({ title: t.title, ...(t.key ? { key: t.key } : {}), error: t.error ?? 'Failed' })) : [],
    yours,
  };
}
