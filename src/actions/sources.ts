// What the Rovo actions read, always as the person calling them: who they mean, the pack for that person
// (a handoff they built in Baton, or a short live read), and links back into Baton. Nothing here writes to
// Jira or Confluence; the only writes are Baton's own cache of a live read.

import { getAppContext } from '@forge/api';
import { GATHER_STEPS, hasPack, REASONS, upgradePack, type GatherStepId, type HandoffRecord, type Pack, type Person } from '../core/handoff';
import { buildPack } from '../core/pack';
import { KEEP_DAYS } from '../core/privacy';
import { effectiveReview, type ReviewState } from '../core/review';
import { ambiguousPerson, linkPack, parsePersonQuery, personNotFound, pickUser, type ActionLink, type ActionResult, type PackSource } from '../core/rovo';
import { siteUrl } from '../handoff/execute';
import { emptyContext, runGatherStep } from '../handoff/gather';
import { getBlob, getPack, getReview, listRecords, putBlob } from '../handoff/store';
import * as jira from '../jira/rest';

/** Rovo allows about 20 s; keep every answer under 15 s (CLAUDE.md). */
const ACTION_BUDGET_MS = 12_500;
const LIVE_TTL_MS = 15 * 60_000;
const LIVE_STEPS: GatherStepId[] = ['graph', 'jira', 'knowledge', 'people'];

export type Surface = 'chat' | 'work-item' | 'mcp';

export interface ActionCall {
  viewer: string;
  cloudId?: string;
  /** The work item the agent was invoked on: set by Jira, not by the model. */
  issueKey?: string;
  surface: Surface;
  started: number;
  deadline: number;
  /** The site's address, read once per call. Never keep it in a module variable: Forge reuses a warm function for other sites. */
  siteUrl?: Promise<string | undefined>;
}

interface RovoContext {
  cloudId?: string;
  agentId?: string;
  jira?: { issueKey?: string };
}

/** The caller is always `context.principal` (never an input): over MCP `payload.context.accountId` is missing. */
export function callOf(payload: { context?: RovoContext } | undefined, context: { principal?: { accountId?: string } } | undefined): ActionCall | ActionResult {
  const viewer = context?.principal?.accountId;
  if (!viewer) return { status: 'error', message: 'No signed-in user: Baton only answers as the person asking.', markdown: 'Baton needs to know who is asking, and this request had no signed-in user.' };
  const rc = payload?.context ?? {};
  const started = Date.now();
  return {
    viewer,
    ...(rc.cloudId ? { cloudId: rc.cloudId } : {}),
    ...(rc.jira?.issueKey ? { issueKey: rc.jira.issueKey } : {}),
    surface: rc.jira?.issueKey ? 'work-item' : rc.agentId ? 'chat' : 'mcp',
    started,
    deadline: started + ACTION_BUDGET_MS,
  };
}

export class ActionFailure extends Error {}

// ---- People ----

export async function resolvePerson(raw: unknown, call: ActionCall): Promise<{ person: Person; self: boolean } | ActionResult> {
  const q = parsePersonQuery(raw);
  if (q.kind === 'self') {
    const me = await jira.getMyself();
    return { person: { accountId: call.viewer, name: me.ok ? me.data.displayName : 'You' }, self: true };
  }
  if (q.kind === 'accountId') {
    const r = await jira.bulkUsers([q.id]);
    const u = r.ok ? r.data.values.find((x) => x.accountId === q.id) : undefined;
    if (!u) return personNotFound(q.id);
    if (u.accountType !== 'atlassian') return { status: 'not_found', message: 'That account is an app, not a person.', markdown: 'That account is an app, not a person.' };
    return { person: { accountId: u.accountId, name: u.displayName }, self: u.accountId === call.viewer };
  }
  const r = await jira.searchUsers(q.text, 10);
  if (!r.ok) throw new ActionFailure(`User search failed (${r.status})`);
  const pick = pickUser(r.data, q.text);
  if (pick.kind === 'none') return personNotFound(q.text);
  if (pick.kind === 'many') return ambiguousPerson(q.text, pick.users);
  return { person: { accountId: pick.user.accountId, name: pick.user.displayName }, self: pick.user.accountId === call.viewer };
}

export const isResult = (x: unknown): x is ActionResult => typeof x === 'object' && x !== null && 'status' in x && 'markdown' in x;

// ---- Links into Baton ----

/** The site's address, for links Baton builds itself. Answers still work without it, just without links. */
export const site = (call: ActionCall): Promise<string | undefined> => (call.siteUrl ??= siteUrl().catch(() => undefined));

/** `<site>/jira/apps/<appId>/<envId><path>`: the global page, at one of its routes. */
export async function batonLink(call: ActionCall, path: string, label: string): Promise<ActionLink> {
  const origin = await site(call);
  let base = '';
  try {
    const app = getAppContext();
    if (origin) base = `${origin}/jira/apps/${app.appAri.appId}/${app.environmentAri.environmentId}`;
  } catch {
    // No app context (tests): links stay empty and answers show the label only.
  }
  return { label, url: base ? `${base}${path}` : '' };
}

// ---- Packs ----

export interface PackFound {
  pack: Pack;
  source: PackSource;
  handoffId?: string;
  review?: ReviewState;
}

/**
 * The viewer's newest handoff for this person with a pack. `open`: none if that one was handed over, since its
 * pack describes work as it was then (packs and successors read live instead; its decisions still hold).
 * Older handoffs never count: the newest one replaced them.
 */
export async function savedHandoff(viewer: string, subjectId: string, which: 'open' | 'any'): Promise<{ id: string; record: HandoffRecord } | undefined> {
  const recs = await listRecords(viewer, 20);
  const newest = recs.find((r) => r.record.subjectId === subjectId && hasPack(r.record.status));
  return newest && (which === 'any' || newest.record.status !== 'handed-over') ? newest : undefined;
}

export async function savedPack(call: ActionCall, subjectId: string, which: 'open' | 'any'): Promise<PackFound | undefined> {
  const saved = await savedHandoff(call.viewer, subjectId, which);
  if (!saved) return undefined;
  const raw = await getPack(saved.id);
  if (!raw) return undefined;
  const pack = linkPack(upgradePack(raw), await site(call));
  const rec = saved.record;
  const exec = rec.summary?.execution;
  return {
    pack,
    handoffId: saved.id,
    review: effectiveReview(pack, await getReview(saved.id)),
    source: {
      kind: 'handoff',
      handoffId: saved.id,
      status: rec.status === 'ready' ? 'ready to review' : rec.status.replace('-', ' '),
      builtAt: pack.builtAt,
      reason: REASONS.find((r) => r.id === rec.reason)?.label,
      ...(rec.lastDay ? { lastDay: rec.lastDay } : {}),
      ...(exec && rec.status === 'handed-over' ? { handedOver: { reassigned: exec.reassigned, ...(exec.finishedAt ? { finishedAt: exec.finishedAt } : {}) } } : {}),
    },
  };
}

interface LiveEntry {
  builtAt: string;
  pack: Pack;
}

const liveKey = (viewer: string, subjectId: string) => `rovo-pack:${viewer}:${subjectId}`;

/**
 * A pack read just now as the viewer: the same gather steps as a handoff, without the AI step.
 * Kept for 15 minutes, so the skill's follow-up calls don't read everything again.
 */
export async function livePack(call: ActionCall, subject: Person): Promise<PackFound> {
  const cached = await getBlob<LiveEntry>(liveKey(call.viewer, subject.accountId)).catch(() => undefined);
  if (cached && Date.now() - Date.parse(cached.builtAt) < LIVE_TTL_MS) return { pack: linkPack(cached.pack, await site(call)), source: { kind: 'live', builtAt: cached.builtAt, cached: true, skipped: [] } };

  const ctx = emptyContext(subject, call.viewer);
  const now = new Date();
  const skipped: string[] = [];
  const steps: Array<{ step: GatherStepId; ms: number; ok: boolean }> = [];
  for (const step of LIVE_STEPS) {
    const label = GATHER_STEPS.find((s) => s.id === step)?.label ?? step;
    if (Date.now() > call.deadline - 2_500) {
      skipped.push(label);
      continue;
    }
    const t = Date.now();
    try {
      await runGatherStep(step, ctx, now);
      steps.push({ step, ms: Date.now() - t, ok: true });
    } catch (e) {
      skipped.push(label);
      steps.push({ step, ms: Date.now() - t, ok: false });
      console.log(JSON.stringify({ event: 'action.gather.failed', step, error: String((e as Error)?.message ?? e).slice(0, 200) }));
    }
  }
  const pack = buildPack(ctx, { now });
  console.log(JSON.stringify({ event: 'action.gather', self: subject.accountId === call.viewer, steps, skipped: skipped.length }));
  if (!skipped.length) await putBlob(liveKey(call.viewer, subject.accountId), { builtAt: pack.builtAt, pack } satisfies LiveEntry, KEEP_DAYS.cache).catch(() => undefined);
  return { pack: linkPack(pack, await site(call)), source: { kind: 'live', builtAt: pack.builtAt, cached: false, skipped } };
}

/** A handoff the viewer built and hasn't handed over yet, else a live read. */
export async function packFor(call: ActionCall, subject: Person): Promise<PackFound> {
  return (await savedPack(call, subject.accountId, 'open')) ?? livePack(call, subject);
}
