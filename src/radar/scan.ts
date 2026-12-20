// Bus-factor radar (Phase 7). A scan reads one Jira project and, if chosen, one Confluence space as the
// signed-in user, in a few short steps the page drives: queue consumers can't act as the user (Spike C).
// The ranking (src/core/busfactor.ts) is pure and takes milliseconds, so it runs at the end of the last
// step. Results are cached per user and project: what one person can see is never shown to another
// (CLAUDE.md), and the Rovo action (Phase 8) reads the same cache.
//
// "Plan a shadow" is the only write: one Jira task, created as the user from the radar's dialog after
// they press Create.

import kvs from '@forge/kvs';
import { randomBytes } from 'node:crypto';
import {
  buildRadar,
  MAX_CHILDREN,
  MAX_EPICS,
  MAX_PAGES,
  RADAR_STEPS,
  SHADOW_LABEL,
  SHADOW_PROPERTY,
  shadowAdf,
  shadowSummary,
  type PersonInfo,
  type Radar,
  type RadarFlag,
  type RadarInput,
  type RadarPage,
  type RadarPlace,
  type RadarStepId,
  type RadarWork,
  type ShadowTask,
} from '../core/busfactor';
import { mapLimit } from '../core/concurrency';
import { isHandoverTitle, originOf, pickTrackerType } from '../core/execute';
import type { Person } from '../core/handoff';
import { KEEP_DAYS } from '../core/privacy';
import { isAccountId, jiraPerson, parseLinks, statusCategory } from '../core/jiraParse';
import type { RawNode } from '../core/normalise';
import * as conf from '../confluence/rest';
import { runCuratedQuery } from '../graph/client';
import { ITEM_QUERIES } from '../graph/queries';
import { confluenceSpaces, siteUrl } from '../handoff/execute';
import { people as graphPeople } from '../handoff/gather';
import { getBlob, putBlob, releaseLock, takeLock } from '../handoff/store';
import * as jira from '../jira/rest';
import { loadDemoState } from '../seed/demoWorkspace';
import type { RadarHome, RadarScanView, ShadowPlan, ShadowResult } from '../shared/defs';

const BUDGET_MS = 11_000;
const WORK_FIELDS = ['summary', 'status', 'assignee', 'priority', 'duedate', 'updated', 'parent', 'issuelinks', 'labels', 'issuetype'];
const SHADOW_JQL = `labels = "${SHADOW_LABEL}" ORDER BY created DESC`;
const TARGET = /^(epic:[A-Z][A-Z0-9_]*-\d+|page:\d+)$/;

type StepStatus = 'pending' | 'done' | 'failed' | 'skipped';
interface StepState {
  status: StepStatus;
  summary?: string;
  error?: string;
  ms?: number;
}

interface RadarScan {
  id: string;
  by: string;
  cloudId: string;
  startedAt: string;
  finishedAt?: string;
  input: RadarInput;
  steps: Record<RadarStepId, StepState>;
  /** Pages still to check, and who Confluence already says created or last edited each. */
  pending?: string[];
  hints?: Record<string, string[]>;
  counts?: { graph: number; history: number; unknown: number };
}

const scanKey = (viewer: string) => `radar-scan:${viewer}`;
const radarKey = (viewer: string, projectId: string) => `radar:${viewer}:${projectId}`;
const latestKey = (viewer: string) => `radar-latest:${viewer}`;
const auditKey = (viewer: string) => `radar-audit:${viewer}`;

export const getCachedRadar = (viewer: string, projectId: string) => getBlob<Radar>(radarKey(viewer, projectId));

function scanView(s: RadarScan): RadarScanView {
  return {
    id: s.id,
    startedAt: s.startedAt,
    project: s.input.project,
    space: s.input.space,
    steps: RADAR_STEPS.map((st) => ({
      id: st.id,
      label: st.label,
      ...s.steps[st.id],
    })),
    done: Boolean(s.finishedAt),
  };
}

const place = (p: { id: string | number; key: string; name: string }): RadarPlace => ({ id: String(p.id), key: p.key, name: p.name });

/** The radar tab: where it can look, the last result for the chosen project, and any scan in progress. */
export async function getRadarHome(viewer: string, projectId?: string): Promise<RadarHome | { error: string }> {
  const [projects, confluence, latest, demo, scan] = await Promise.all([
    jira.browsableProjects(),
    confluenceSpaces(),
    kvs.get<{ projectId: string; spaceId: string | null }>(latestKey(viewer)),
    loadDemoState().catch(() => undefined),
    getBlob<RadarScan>(scanKey(viewer)).catch(() => undefined),
  ]);
  if (!projects.ok)
    return {
      error: `Couldn't list your Jira projects (${projects.status}): ${projects.error}`,
    };
  const list = projects.data.values.filter((p) => !p.archived).map(place);
  const has = (id: string | undefined) => (id && list.some((p) => p.id === id) ? id : undefined);
  const defaultProjectId = has(projectId) ?? has(latest?.projectId) ?? has(demo?.project?.id) ?? list[0]?.id;
  const spaceIds = new Set(confluence.spaces.map((s) => s.id));
  const defaultSpaceId = latest ? (latest.spaceId && spaceIds.has(latest.spaceId) ? latest.spaceId : null) : demo?.space?.id && spaceIds.has(demo.space.id) ? demo.space.id : null;
  // Only a project they can still browse: a cached radar must not outlive their access.
  const radar = defaultProjectId ? ((await getCachedRadar(viewer, defaultProjectId).catch(() => undefined)) ?? null) : null;
  const fresh = scan && !scan.finishedAt && Date.now() - Date.parse(scan.startedAt) < 5 * 60_000 && has(scan.input.project.id);
  return {
    places: {
      projects: list,
      confluence: {
        access: confluence.access,
        spaces: confluence.spaces,
        ...(confluence.message ? { message: confluence.message } : {}),
      },
      ...(defaultProjectId ? { defaultProjectId } : {}),
      defaultSpaceId,
    },
    radar,
    scan: fresh ? scanView(scan) : null,
  };
}

export async function startScan(viewer: string, cloudId: string | undefined, choice: { projectId?: unknown; spaceId?: unknown }): Promise<RadarScanView | { error: string }> {
  const projectId = typeof choice.projectId === 'string' && /^\d+$/.test(choice.projectId) ? choice.projectId : null;
  const spaceId = typeof choice.spaceId === 'string' && /^\d+$/.test(choice.spaceId) ? choice.spaceId : null;
  if (!projectId) return { error: 'Choose a Jira project to scan.' };
  if (!cloudId) return { error: 'No site in this context.' };
  const [project, space, site] = await Promise.all([jira.getProject(projectId), spaceId ? conf.getSpace(spaceId) : Promise.resolve(null), siteUrl()]);
  if (!project.ok || !project.data)
    return {
      error: project.ok ? "That Jira project can't be found, or you can't see it." : `Couldn't open the Jira project (${project.status}): ${project.error}`,
    };
  if (space && !space.ok)
    return {
      error: `Couldn't open the Confluence space (${space.status}): ${space.error}`,
    };
  const scan: RadarScan = {
    id: randomBytes(6).toString('hex'),
    by: viewer,
    cloudId,
    startedAt: new Date().toISOString(),
    input: {
      project: place(project.data),
      space: space?.ok ? place(space.data) : null,
      ...(site ? { siteUrl: site } : {}),
      work: [],
      pages: [],
      shadows: [],
      people: {},
      gaps: [],
    },
    steps: {
      work: { status: 'pending' },
      pages: space ? { status: 'pending' } : { status: 'skipped', summary: 'No Confluence space chosen' },
      people: { status: 'pending' },
    },
  };
  await putBlob(scanKey(viewer), scan, KEEP_DAYS.cache);
  console.log(
    JSON.stringify({
      event: 'radar.scan.start',
      scan: scan.id,
      project: scan.input.project.key,
      space: Boolean(space),
      site: Boolean(site),
    }),
  );
  return scanView(scan);
}

/** Runs the next part of the scan. The page calls it until `done`. */
/** `budgetMs`: how long the page step may keep checking editors before saving and returning (Rovo actions pass less). */
export async function runRadarStep(viewer: string, digest: boolean, budgetMs = BUDGET_MS): Promise<{ scan: RadarScanView; radar?: Radar; busy?: boolean } | { error: string }> {
  if (!(await takeLock(`radar-lock:${viewer}`))) {
    const s = await getBlob<RadarScan>(scanKey(viewer));
    return s ? { scan: scanView(s), busy: true } : { error: 'No scan is running.' };
  }
  try {
    const s = await getBlob<RadarScan>(scanKey(viewer));
    if (!s) return { error: 'No scan is running. Start one.' };
    if (s.finishedAt) return { scan: scanView(s), ...(await radarIfAny(viewer, s)) };
    const step = RADAR_STEPS.find((st) => s.steps[st.id].status === 'pending')?.id;
    if (!step) return { scan: scanView(s) };
    const started = Date.now();
    let state: StepState;
    try {
      state = await STEPS[step](s, Math.min(BUDGET_MS, Math.max(1_000, budgetMs)));
    } catch (e) {
      state = {
        status: 'failed',
        error: String((e as Error)?.message ?? e).slice(0, 300),
      };
    }
    state.ms = (s.steps[step].ms ?? 0) + (Date.now() - started);
    s.steps[step] = state;
    console.log(
      JSON.stringify({
        event: 'radar.scan.step',
        scan: s.id,
        step,
        status: state.status,
        ms: Date.now() - started,
        summary: state.summary ?? state.error,
      }),
    );
    let radar: Radar | undefined;
    if (step === 'people' && state.status === 'done') {
      radar = buildRadar(s.input, new Date());
      await putBlob(radarKey(viewer, s.input.project.id), radar, KEEP_DAYS.radar);
      await kvs.set(latestKey(viewer), { projectId: s.input.project.id, spaceId: s.input.space?.id ?? null }, { ttl: { value: KEEP_DAYS.radar, unit: 'DAYS' } });
      s.finishedAt = new Date().toISOString();
      logDone(s, radar, digest);
    } else if (step === 'people') {
      s.finishedAt = new Date().toISOString();
    }
    await putBlob(scanKey(viewer), s, KEEP_DAYS.cache);
    return { scan: scanView(s), ...(radar ? { radar } : {}) };
  } finally {
    await releaseLock(`radar-lock:${viewer}`);
  }
}

async function radarIfAny(viewer: string, s: RadarScan): Promise<{ radar?: Radar }> {
  const radar = await getCachedRadar(viewer, s.input.project.id);
  return radar ? { radar } : {};
}

function logDone(s: RadarScan, r: Radar, digest: boolean) {
  const count = (pred: (f: RadarFlag) => boolean) => r.flags.filter(pred).length;
  console.log(
    JSON.stringify({
      event: 'radar.scan.done',
      scan: s.id,
      project: r.project.key,
      ms: Date.now() - Date.parse(s.startedAt),
      checked: r.checked,
      flags: r.flags.length,
      single: count((f) => f.exposure === 'single'),
      mostly: count((f) => f.exposure === 'mostly'),
      high: count((f) => f.level === 'high'),
      shadows: count((f) => Boolean(f.shadow)),
      people: r.people.length,
      gaps: r.gaps.length,
    }),
  );
  // Development only (names): one line per flag, to check the ranking against the site.
  if (digest) {
    for (const f of r.flags) {
      console.log(
        JSON.stringify({
          event: 'radar.digest',
          id: f.id,
          title: f.title.slice(0, 60),
          level: f.level,
          exposure: f.exposure,
          held: `${f.held}/${f.total}`,
          holder: f.holder.name,
          score: f.score,
          reasons: f.reasons,
          candidates: f.candidates.map((c) => `${c.person.name} ${c.score}`),
          shadow: f.shadow?.key,
        }),
      );
    }
  }
}

// ---- Steps ----

const STEPS: Record<RadarStepId, (s: RadarScan, budgetMs: number) => Promise<StepState>> = {
  work: stepWork,
  pages: stepPages,
  people: stepPeople,
};

function notePerson(s: RadarScan, raw: unknown) {
  const o = raw as
    | {
        accountId?: string;
        displayName?: string;
        active?: boolean;
        accountType?: string;
      }
    | null
    | undefined;
  if (!o?.accountId) return;
  s.input.people[o.accountId] = {
    name: o.displayName ?? s.input.people[o.accountId]?.name ?? 'Unknown user',
    ...(typeof o.active === 'boolean' ? { active: o.active } : {}),
    ...(o.accountType === 'app' ? { app: true } : {}),
  };
}

async function searchAll(jql: string, max: number): Promise<{ ok: true; issues: jira.JiraIssue[]; more: boolean } | { ok: false; error: string }> {
  const issues: jira.JiraIssue[] = [];
  let token: string | undefined;
  do {
    const r = await jira.searchIssues(jql, WORK_FIELDS, Math.min(100, max + 1 - issues.length), token);
    if (!r.ok) return { ok: false, error: `${r.status}: ${r.error}` };
    issues.push(...r.data.issues);
    token = r.data.nextPageToken;
  } while (token && issues.length <= max);
  return {
    ok: true,
    issues: issues.slice(0, max),
    more: issues.length > max || Boolean(token),
  };
}

function toWork(s: RadarScan, i: jira.JiraIssue, epic: boolean): RadarWork {
  const f = i.fields;
  notePerson(s, f.assignee);
  const assignee = jiraPerson(f.assignee);
  const parentKey = (f.parent as { key?: string } | undefined)?.key;
  const priority = (f.priority as { name?: string } | undefined)?.name;
  return {
    id: i.id,
    key: i.key,
    summary: typeof f.summary === 'string' ? f.summary : i.key,
    epic,
    ...(parentKey && !epic ? { parentKey } : {}),
    status: (f.status as { name?: string } | undefined)?.name ?? 'Unknown',
    category: statusCategory(f.status),
    ...(assignee ? { assignee } : {}),
    ...(priority ? { priority } : {}),
    ...(typeof f.duedate === 'string' ? { due: f.duedate } : {}),
    ...(typeof f.updated === 'string' ? { updated: f.updated } : {}),
    ...(Array.isArray(f.labels) && f.labels.includes(SHADOW_LABEL) ? { shadow: true } : {}),
    links: parseLinks(f.issuelinks).map((l) => ({
      key: l.key,
      direction: l.direction,
      category: l.statusCategory ?? 'new',
    })),
  };
}

async function stepWork(s: RadarScan): Promise<StepState> {
  const p = s.input.project;
  const epics = await searchAll(`project = ${p.id} AND issuetype = Epic AND statusCategory != Done ORDER BY updated DESC`, MAX_EPICS);
  if (!epics.ok) {
    s.input.gaps.push(`Couldn't read the epics in ${p.key} (${epics.error}).`);
    return { status: 'failed', error: epics.error };
  }
  if (epics.more) s.input.gaps.push(`Checked the ${MAX_EPICS} most recently updated open epics in ${p.key}.`);
  s.input.work = epics.issues.map((i) => toWork(s, i, true));
  let children = 0;
  if (epics.issues.length) {
    const kids = await searchAll(`parent in (${epics.issues.map((i) => i.key).join(', ')}) ORDER BY updated DESC`, MAX_CHILDREN);
    if (!kids.ok) {
      s.input.gaps.push(`Couldn't read the work items in ${p.key}'s epics (${kids.error}).`);
      return { status: 'failed', error: kids.error };
    }
    if (kids.more) s.input.gaps.push(`Read the ${MAX_CHILDREN} most recently updated work items in ${p.key}'s epics.`);
    s.input.work.push(...kids.issues.map((i) => toWork(s, i, false)));
    children = kids.issues.length;
  }
  const shadows = await jira.searchWithProperty(SHADOW_JQL, ['summary', 'status', 'assignee', 'created'], SHADOW_PROPERTY, 100);
  if (shadows.ok) {
    s.input.shadows = shadows.data.issues.flatMap((i): ShadowTask[] => {
      const target = (i.properties?.[SHADOW_PROPERTY] as { target?: unknown } | undefined)?.target;
      if (typeof target !== 'string' || !TARGET.test(target)) return [];
      notePerson(s, i.fields.assignee);
      const assignee = jiraPerson(i.fields.assignee);
      return [
        {
          key: i.key,
          target,
          ...(assignee ? { assignee } : {}),
          status: (i.fields.status as { name?: string } | undefined)?.name ?? 'Unknown',
          category: statusCategory(i.fields.status),
          ...(typeof i.fields.created === 'string' ? { created: i.fields.created } : {}),
        },
      ];
    });
  } else {
    s.input.gaps.push(`Couldn't look for shadow tasks (${shadows.status}), so planned shadows may not show.`);
  }
  const shadowCount = s.input.shadows.length;
  return {
    status: 'done',
    summary: `${epics.issues.length} open epics, ${children} work items${shadowCount ? `, ${shadowCount} shadow tasks` : ''}`,
  };
}

async function stepPages(s: RadarScan, budgetMs = BUDGET_MS): Promise<StepState> {
  const space = s.input.space!;
  if (!s.pending) {
    const [r, sp] = await Promise.all([conf.recentSpacePages(space.id, MAX_PAGES + 2), conf.getSpace(space.id)]);
    if (!r.ok) {
      s.input.gaps.push(`Couldn't list the pages in ${space.key} (${r.status}).`);
      return { status: 'failed', error: `${r.status}: ${r.error}` };
    }
    // The space's home page is its front door, made for whoever created the space: not knowledge to lose.
    const homeId = sp.ok && sp.data.homepageId ? String(sp.data.homepageId) : null;
    const all = r.data.results.filter((p) => String(p.id) !== homeId && !isHandoverTitle(p.title));
    const list = all.slice(0, MAX_PAGES);
    if (all.length > MAX_PAGES || r.data.results.length >= MAX_PAGES + 2) s.input.gaps.push(`Checked the ${MAX_PAGES} most recently edited pages in ${space.key}.`);
    const site = s.input.siteUrl ?? originOf(r.data._links?.base);
    s.input.pages = list.map((p): RadarPage => ({
      id: String(p.id),
      title: p.title,
      ...(site && p._links?.webui?.startsWith('/') ? { url: `${site}/wiki${p._links.webui}` } : {}),
      ...(p.version?.number ? { version: p.version.number } : {}),
      ...(p.version?.createdAt ? { updated: p.version.createdAt } : {}),
      ...(p.ownerId ? { ownerId: p.ownerId } : {}),
    }));
    s.hints = Object.fromEntries(list.map((p) => [String(p.id), [...new Set([p.authorId, p.version?.authorId].filter((a): a is string => Boolean(a)))]]));
    s.pending = s.input.pages.map((p) => p.id);
    s.counts = { graph: 0, history: 0, unknown: 0 };
  }
  const started = Date.now();
  const byId = new Map(s.input.pages.map((p) => [p.id, p]));
  while (s.pending.length && Date.now() - started < budgetMs) {
    const batch = s.pending.splice(0, 6);
    await mapLimit(batch, 6, async (id) => {
      const page = byId.get(id)!;
      const hints = s.hints?.[id] ?? [];
      const run = await runCuratedQuery<RawNode>(ITEM_QUERIES.pageContributors, `ari:cloud:confluence:${s.cloudId}:page/${id}`, { maxPages: 2, timeBudgetMs: 6000 });
      const found = run.ok ? graphPeople(run.nodes, ITEM_QUERIES.pageContributors.id) : [];
      // Every page has its creator, so an empty answer means "not indexed yet", not "nobody".
      if (found.length) {
        for (const p of found) if (!s.input.people[p.accountId]) s.input.people[p.accountId] = { name: p.name };
        page.editors = [...new Set([...found.map((p) => p.accountId), ...hints])];
        page.source = 'graph';
        s.counts!.graph++;
        return;
      }
      const versions = await conf.pageVersions(id);
      const authors = versions.ok ? versions.data.results.map((v) => v.authorId).filter((a): a is string => Boolean(a)) : [];
      if (authors.length) {
        page.editors = [...new Set([...authors, ...hints])];
        page.source = 'history';
        s.counts!.history++;
      } else {
        page.editors = [];
        s.counts!.unknown++;
      }
    });
  }
  const c = s.counts!;
  const checked = c.graph + c.history + c.unknown;
  if (s.pending.length)
    return {
      status: 'pending',
      summary: `Checked ${checked} of ${s.input.pages.length} pages`,
    };
  if (c.unknown) s.input.gaps.push(`Couldn't tell who edited ${c.unknown} of the pages in ${space.key}, so they aren't ranked.`);
  return {
    status: 'done',
    summary: `${s.input.pages.length} pages: ${c.graph} from Teamwork Graph, ${c.history} from page history${c.unknown ? `, ${c.unknown} unknown` : ''}`,
  };
}

async function stepPeople(s: RadarScan): Promise<StepState> {
  const ids = new Set<string>();
  for (const w of s.input.work) if (w.assignee) ids.add(w.assignee.accountId);
  for (const p of s.input.pages) {
    for (const id of p.editors ?? []) ids.add(id);
    if (p.ownerId) ids.add(p.ownerId);
  }
  const missing = [...ids].filter((id) => isAccountId(id) && s.input.people[id]?.active === undefined);
  const chunks = Array.from({ length: Math.ceil(missing.length / 50) }, (_, i) => missing.slice(i * 50, i * 50 + 50));
  let failed = 0;
  await mapLimit(chunks, 3, async (chunk) => {
    const r = await jira.bulkUsers(chunk);
    if (!r.ok) {
      failed += chunk.length;
      return;
    }
    for (const u of r.data.values) notePerson(s, u);
  });
  if (failed) s.input.gaps.push(`Couldn't look up ${failed} people, so they're treated as active.`);
  const named = Object.values(s.input.people).filter((p: PersonInfo) => p.active !== undefined).length;
  return { status: 'done', summary: `${ids.size} people (${named} looked up)` };
}

// ---- Plan a shadow ----

async function findFlag(viewer: string, projectId: unknown, flagId: unknown): Promise<{ radar: Radar; flag: RadarFlag } | { error: string }> {
  if (typeof projectId !== 'string' || typeof flagId !== 'string') return { error: 'Missing project or item.' };
  const radar = await getCachedRadar(viewer, projectId);
  const flag = radar?.flags.find((f) => f.id === flagId);
  return radar && flag
    ? { radar, flag }
    : {
        error: "That item isn't on your latest scan. Scan again, then plan the shadow.",
      };
}

/** What the dialog shows before anything is created. Changes nothing. */
export async function getShadowPlan(viewer: string, args: { projectId?: unknown; flagId?: unknown }): Promise<ShadowPlan | { error: string }> {
  const found = await findFlag(viewer, args.projectId, args.flagId);
  if ('error' in found) return found;
  const [me, project] = await Promise.all([jira.getMyself(), jira.getProject(found.radar.project.id)]);
  const type = project.ok && project.data ? pickTrackerType(project.data.issueTypes ?? []) : undefined;
  const blockers: string[] = [];
  if (!project.ok || !project.data) blockers.push(`Couldn't open ${found.radar.project.key} to create the task.`);
  else if (!type) blockers.push(`${found.radar.project.key} has no work type Baton can use for a task.`);
  if (found.flag.shadow && !found.flag.shadow.done) blockers.push(`A shadow is already planned: ${found.flag.shadow.key}.`);
  return {
    flag: found.flag,
    project: found.radar.project,
    by: { accountId: viewer, name: me.ok ? me.data.displayName : 'You' },
    ...(type ? { issueType: type.name } : {}),
    summary: shadowSummary(found.flag),
    blockers,
  };
}

/** Creates the shadow task, as the user, after they confirm in the dialog. */
export async function planShadow(viewer: string, args: { projectId?: unknown; flagId?: unknown; accountId?: unknown }): Promise<ShadowResult | { error: string }> {
  const started = Date.now();
  const found = await findFlag(viewer, args.projectId, args.flagId);
  if ('error' in found) return found;
  const { radar, flag } = found;
  const accountId = typeof args.accountId === 'string' && isAccountId(args.accountId) ? args.accountId : null;
  if (!accountId) return { error: 'Choose who should shadow.' };
  if (accountId === flag.holder.accountId)
    return {
      error: `${flag.holder.name} already holds this. Choose someone else to shadow.`,
    };
  const lock = `radar-shadow-lock:${radar.project.id}:${flag.id}`;
  if (!(await takeLock(lock, 30)))
    return {
      error: 'This shadow is already being created. Wait a moment, then scan again.',
    };
  try {
    const [users, me, project, site] = await Promise.all([jira.bulkUsers([accountId]), jira.getMyself(), jira.getProject(radar.project.id), siteUrl()]);
    const user = users.ok ? users.data.values.find((u) => u.accountId === accountId) : undefined;
    if (!user || !user.active || user.accountType !== 'atlassian') return { error: "That person isn't an active user you can see in Jira." };
    const shadow: Person = { accountId, name: user.displayName };
    const by: Person = {
      accountId: viewer,
      name: me.ok ? me.data.displayName : 'You',
    };
    const url = (key: string) => (site ? `${site}/browse/${key}` : undefined);

    // Already planned (another tab, or someone else)? Point at it rather than make a second one.
    const open = await jira.searchWithProperty(`labels = "${SHADOW_LABEL}" AND statusCategory != Done ORDER BY created DESC`, ['assignee', 'status'], SHADOW_PROPERTY, 50);
    const existing = open.ok ? open.data.issues.find((i) => (i.properties?.[SHADOW_PROPERTY] as { target?: unknown } | undefined)?.target === flag.id) : undefined;
    if (existing) {
      const assignee = jiraPerson(existing.fields.assignee);
      flag.shadow = {
        key: existing.key,
        ...(url(existing.key) ? { url: url(existing.key) } : {}),
        ...(assignee ? { assignee } : {}),
        status: (existing.fields.status as { name?: string } | undefined)?.name ?? 'Open',
        done: false,
      };
      await putBlob(radarKey(viewer, radar.project.id), radar, KEEP_DAYS.radar);
      console.log(
        JSON.stringify({
          event: 'radar.shadow',
          project: radar.project.key,
          kind: flag.kind,
          key: existing.key,
          ok: true,
          how: 'found',
          ms: Date.now() - started,
        }),
      );
      return {
        key: existing.key,
        ...(flag.shadow.url ? { url: flag.shadow.url } : {}),
        ...(assignee ? { assignee } : {}),
        existing: true,
        notes: [`A shadow was already planned for this: ${existing.key}.`],
        radar,
      };
    }

    const type = project.ok && project.data ? pickTrackerType(project.data.issueTypes ?? []) : undefined;
    if (!type)
      return {
        error: `${radar.project.key} has no work type Baton can use for a task.`,
      };
    const ref = randomBytes(4).toString('hex');
    const fields: Record<string, unknown> = {
      project: { id: radar.project.id },
      issuetype: { id: type.id },
      summary: shadowSummary(flag),
      description: shadowAdf(flag, { shadow, by, ref }),
      assignee: { accountId },
      labels: [SHADOW_LABEL],
      ...(flag.kind === 'epic' ? { parent: { key: flag.key } } : {}),
    };
    const properties = [
      {
        key: SHADOW_PROPERTY,
        value: {
          // No account ids: anyone who can see the work item can read this, and people are in its description.
          target: flag.id,
          ref,
          at: new Date().toISOString(),
        },
      },
    ];
    const notes: string[] = [];
    let r = await jira.createIssue(fields, properties);
    // Jira can refuse the epic link or the assignee (project settings, permissions). Drop just that, and say so.
    if (!r.ok && r.status === 400 && fields.parent && /parent/i.test(r.error)) {
      delete fields.parent;
      notes.push(`Jira didn't accept it as part of ${flag.key}, so it links to the epic in its description instead.`);
      r = await jira.createIssue(fields, properties);
    }
    if (!r.ok && r.status === 400 && /assignee/i.test(r.error)) {
      delete fields.assignee;
      notes.push(`Jira didn't accept ${shadow.name} as the assignee in ${radar.project.key}: assign it in Jira.`);
      r = await jira.createIssue(fields, properties);
    }
    const assigned = Boolean(fields.assignee);
    await appendAudit(viewer, {
      at: new Date().toISOString(),
      action: 'shadow.create',
      project: radar.project.key,
      target: flag.id,
      ok: r.ok,
      ...(r.ok ? { key: r.data.key } : { error: `${r.status}: ${r.error}`.slice(0, 300) }),
      shadow: accountId,
      assigned,
      notes,
    });
    console.log(
      JSON.stringify({
        event: 'radar.shadow',
        project: radar.project.key,
        kind: flag.kind,
        ok: r.ok,
        how: r.ok ? 'created' : 'failed',
        ...(r.ok ? { key: r.data.key } : { status: r.status, error: r.error.slice(0, 200) }),
        parent: Boolean(fields.parent),
        assigned,
        ms: Date.now() - started,
      }),
    );
    if (!r.ok) return { error: `Jira didn't create the task (${r.status}): ${r.error}` };

    flag.shadow = {
      key: r.data.key,
      ...(url(r.data.key) ? { url: url(r.data.key) } : {}),
      ...(assigned ? { assignee: shadow } : {}),
      status: 'To Do',
      done: false,
    };
    await putBlob(radarKey(viewer, radar.project.id), radar, KEEP_DAYS.radar);
    return {
      key: r.data.key,
      ...(flag.shadow.url ? { url: flag.shadow.url } : {}),
      ...(assigned ? { assignee: shadow } : {}),
      existing: false,
      notes,
      radar,
    };
  } finally {
    await releaseLock(lock);
  }
}

interface ShadowAudit {
  at: string;
  action: 'shadow.create';
  project: string;
  target: string;
  ok: boolean;
  key?: string;
  error?: string;
  shadow: string;
  assigned: boolean;
  notes: string[];
}

async function appendAudit(viewer: string, entry: ShadowAudit): Promise<void> {
  const list = (await getBlob<ShadowAudit[]>(auditKey(viewer)).catch(() => undefined)) ?? [];
  await putBlob(auditKey(viewer), [...list, entry].slice(-500), KEEP_DAYS.run);
}
