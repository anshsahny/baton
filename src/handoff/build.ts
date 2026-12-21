// Handoff orchestration: start a handoff, gather its context step by step as the viewer (resolvers),
// then analyse it in a queue consumer (no user needed: it only reads what was gathered).

import { Queue } from '@forge/events';
import { runAi } from '../ai/analyse';
import { forgeLlm } from '../ai/forgeLlm';
import { executionCounts, executionState } from '../core/execute';
import { analysisStuck, hasPack, newSteps, nextGatherStep, packSummary, pendingAi, REASONS, upgradePack, type GatheredContext, type HandoffReason, type HandoffRecord, type Pack, type PackAi, type Person } from '../core/handoff';
import { describeLlmError, llmLimitNote } from '../core/llm';
import { buildPack, packDigest } from '../core/pack';
import { applyReviewChanges, effectiveReview, type Review } from '../core/review';
import type { HandoffView } from '../shared/defs';
import { emptyContext, runGatherStep } from './gather';
import { deleteContext, getAudit, getContext, getExecution, getPack, getRecord, getReview, listRecords, newHandoffId, putContext, putPack, putRecord, putReview } from './store';

const queue = new Queue({ key: 'baton-jobs' });

export class NotFound extends Error {}

function view(id: string, stored: HandoffRecord, pack?: HandoffView['pack'], review?: Review, execution?: HandoffView['execution']): HandoffView {
  const rec: HandoffRecord = analysisStuck(stored) ? { ...stored, status: 'failed', error: "Building the pack didn't finish in time." } : stored;
  return {
    id,
    subject: { accountId: rec.subjectId, name: rec.subjectName },
    reason: rec.reason,
    ...(rec.lastDay ? { lastDay: rec.lastDay } : {}),
    status: rec.status,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    steps: rec.steps,
    ...(rec.summary ? { summary: rec.summary } : {}),
    ...(rec.error ? { failure: rec.error } : {}),
    ...(pack ? { pack } : {}),
    ...(review ? { review } : {}),
    ...(execution ? { execution } : {}),
  };
}

/** The record, only if `viewer` created it: everything in it was read with their permissions. */
export async function ownRecord(viewer: string, id: string): Promise<HandoffRecord> {
  const rec = typeof id === 'string' && id ? await getRecord(id) : undefined;
  if (!rec || rec.createdBy !== viewer) throw new NotFound('No such handoff.');
  return rec;
}

export async function startHandoff(viewer: string, subject: Person, reason: HandoffReason, lastDay?: string): Promise<HandoffView> {
  const id = newHandoffId();
  const now = new Date().toISOString();
  const rec: HandoffRecord = { createdBy: viewer, subjectId: subject.accountId, subjectName: subject.name, reason, ...(lastDay ? { lastDay } : {}), status: 'gathering', createdAt: now, updatedAt: now, steps: newSteps() };
  await putContext(id, emptyContext(subject, viewer));
  await putRecord(id, rec);
  console.log(JSON.stringify({ event: 'handoff.start', id, self: subject.accountId === viewer, reason, lastDay: Boolean(lastDay) }));
  return view(id, rec);
}

/**
 * Runs the next gather step; after the last one, queues the analysis. Call until status isn't `gathering`.
 * `digest`: log a readable summary of the pack when it's built (development only: it contains names).
 */
export async function runNextStep(viewer: string, id: string, digest = false): Promise<HandoffView> {
  const rec = await ownRecord(viewer, id);
  if (rec.status !== 'gathering') return view(id, rec);
  const stepId = nextGatherStep(rec.steps);

  if (stepId) {
    const ctx = await getContext(id);
    if (!ctx) throw new NotFound('This handoff\'s gathered data is missing.');
    const started = Date.now();
    const step = rec.steps.find((s) => s.id === stepId)!;
    try {
      const { summary, error } = await runGatherStep(stepId, ctx, new Date());
      const bytes = await putContext(id, ctx);
      Object.assign(step, error ? { status: 'failed', error: error.slice(0, 300) } : { status: 'done', summary }, { ms: Date.now() - started });
      console.log(JSON.stringify({ event: 'handoff.step', id, step: stepId, ok: !error, ms: step.ms, summary, bytes, ...(error ? { error: step.error } : {}) }));
    } catch (e) {
      // Best effort: a failed source never blocks the pack (PLAN 3.3: never show a blank pack).
      Object.assign(step, { status: 'failed', error: String((e as Error)?.message ?? e).slice(0, 300), ms: Date.now() - started });
      console.error(JSON.stringify({ event: 'handoff.step', id, step: stepId, ok: false, ms: step.ms, error: step.error }));
    }
  }

  const last = !nextGatherStep(rec.steps);
  if (last) rec.status = 'analysing';
  rec.updatedAt = new Date().toISOString();
  // Saved before the job is queued: the job only runs for a handoff that is being analysed, and a save
  // after it could undo what the job wrote.
  await putRecord(id, rec);
  if (last) {
    try {
      const { jobId } = await queue.push({ body: { kind: 'analyse', handoffId: id, digest } });
      console.log(JSON.stringify({ event: 'handoff.queued', id, jobId }));
    } catch (e) {
      rec.status = 'gathering'; // every step is done, so the next call only queues the job again
      await putRecord(id, rec);
      throw e;
    }
  }
  return view(id, rec);
}

export async function getHandoff(viewer: string, id: string): Promise<HandoffView> {
  const rec = await ownRecord(viewer, id);
  if (!hasPack(rec.status)) return view(id, rec);
  const ran = rec.status === 'handing-over' || rec.status === 'handed-over';
  const [pack, review, exec, audit] = await Promise.all([getPack(id), getReview(id), ran ? getExecution(id) : undefined, ran ? getAudit(id) : []]);
  const execution = exec ? { ...exec, state: executionState(exec), counts: executionCounts(exec), audit } : undefined;
  return pack ? view(id, rec, upgradePack(pack), review, execution) : view(id, rec, undefined, undefined, execution);
}

/** Saves the reviewer's include/successor choices. Only the creator can review, and only a ready pack. */
export async function saveReview(viewer: string, id: string, changes: { items?: unknown; decisions?: unknown }): Promise<{ review: Review } | { error: string }> {
  const rec = await ownRecord(viewer, id);
  if (rec.status !== 'ready') return { error: 'This pack is not ready yet.' };
  const [pack, review] = await Promise.all([getPack(id), getReview(id)]);
  if (!pack) return { error: "This pack's data is missing. Rebuild it." };
  const result = applyReviewChanges(pack, review, changes, new Date());
  if ('error' in result) return result;
  await putReview(id, result.review);
  const t = effectiveReview(pack, result.review).totals;
  console.log(JSON.stringify({ event: 'handoff.review', id, items: Array.isArray(changes.items) ? changes.items.length : 0, decisions: Array.isArray(changes.decisions) ? changes.decisions.length : 0, totals: t }));
  return result;
}

export async function listHandoffs(viewer: string): Promise<HandoffView[]> {
  return (await listRecords(viewer)).map(({ id, record }) => view(id, record));
}

/** Queue consumer: builds the pack from stored context. Runs without a user (Spike C). */
export async function analyseHandoff(id: string, digest = false): Promise<void> {
  const started = Date.now();
  const rec = await getRecord(id);
  if (!rec) {
    console.warn(JSON.stringify({ event: 'handoff.analysed', id, ok: false, error: 'record missing' }));
    return;
  }
  // Forge can deliver a job twice. The first run deletes the gathered text, so a second must not run.
  if (rec.status !== 'analysing') {
    console.warn(JSON.stringify({ event: 'handoff.analysed', id, skipped: rec.status }));
    return;
  }
  try {
    const ctx = await getContext(id);
    if (!ctx) throw new Error('Gathered data is missing.');
    const pack = buildPack(ctx, { now: new Date(), ...(rec.lastDay ? { lastDay: rec.lastDay } : {}) });
    // The pack is usable before the LLM part: show it now, add decisions and the summary when they're ready.
    pack.ai = pendingAi(new Date());
    const bytes = await putPack(id, pack);
    if (digest) console.log(JSON.stringify({ event: 'handoff.digest', id, ...packDigest(pack) }));
    rec.summary = packSummary(pack);
    rec.status = 'ready';
    delete rec.error;
    console.log(JSON.stringify({ event: 'handoff.analysed', id, ok: true, ms: Date.now() - started, bytes, summary: rec.summary, sources: ctx.sources.map((s) => `${s.id}:${s.ok ? s.count : 'failed'}${s.fallback ? '*' : ''}`) }));
    rec.updatedAt = new Date().toISOString();
    await putRecord(id, rec);
    // The pack is already stored and ready: an AI failure must not mark it failed.
    await addAi(id, rec, ctx, pack, digest).catch((e) => console.error(JSON.stringify({ event: 'ai.failed', id, error: describeLlmError(e) })));
  } catch (e) {
    rec.status = 'failed';
    rec.error = String((e as Error)?.message ?? e).slice(0, 300);
    console.error(JSON.stringify({ event: 'handoff.analysed', id, ok: false, ms: Date.now() - started, error: rec.error }));
    rec.updatedAt = new Date().toISOString();
    await putRecord(id, rec);
  }
  // The text of their comments and pages was only needed here; "Try again" reads it all afresh.
  await deleteContext(id).catch((e) => console.warn(JSON.stringify({ event: 'handoff.context.kept', id, error: String((e as Error)?.message ?? e).slice(0, 200) })));
}

/** The LLM part (Phase 4). Never fails the pack: problems end up in `pack.ai.note`. */
async function addAi(id: string, rec: HandoffRecord, ctx: GatheredContext, pack: Pack, digest: boolean): Promise<void> {
  const started = Date.now();
  let ai: PackAi;
  try {
    ai = await runAi(ctx, pack, {
      llm: forgeLlm,
      reason: REASONS.find((r) => r.id === rec.reason)?.label,
      selfTest: digest,
      log: (e) => console.log(JSON.stringify({ ...e, id })),
    });
  } catch (e) {
    ai = { ...(pack.ai ?? pendingAi(new Date(started))), status: 'unavailable', decisionsStatus: 'failed', summaryStatus: 'failed', finishedAt: new Date().toISOString(), note: llmLimitNote(describeLlmError(e)) ?? `AI analysis failed: ${describeLlmError(e)}` };
    console.error(JSON.stringify({ event: 'ai.failed', id, error: ai.note }));
  }
  pack.ai = ai;
  await putPack(id, pack);
  rec.summary = packSummary(pack);
  rec.updatedAt = new Date().toISOString();
  await putRecord(id, rec);
  console.log(
    JSON.stringify({
      event: 'ai.done',
      id,
      ms: Date.now() - started,
      status: ai.status,
      documents: ai.documents,
      decisions: ai.decisions.length,
      rejected: ai.rejected,
      summaryLines: (ai.summary?.overview.length ?? 0) + (ai.summary?.risks.length ?? 0),
      calls: ai.calls.length,
      in: ai.inputTokens,
      out: ai.outputTokens,
      usd: ai.usd,
      ...(ai.note ? { note: ai.note } : {}),
    }),
  );
  // Development only: the decisions and summary in full (they contain names and quotes).
  if (digest) {
    console.log(
      JSON.stringify({
        event: 'ai.digest',
        id,
        decisions: ai.decisions.map((d) => `${d.key ?? d.sourceTitle.slice(0, 40)} | ${d.decision} | "${d.quote.slice(0, 140)}"`),
        overview: ai.summary?.overview.map((l) => `${l.text} [${l.refs.map((r) => r.label).join(', ')}]`),
        risks: ai.summary?.risks.map((l) => `${l.text} [${l.refs.map((r) => r.label).join(', ')}]`),
      }),
    );
  }
}
