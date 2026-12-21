// The LLM part of a pack: decisions (Haiku, in batches) and a grounded summary (Sonnet). Runs in the
// queue consumer, on text the resolvers already read as the user. No Forge imports: the LLM is passed in,
// so tests drive the whole pipeline with a fake.
//
// Nothing the model says is shown unless it passes verification (CLAUDE.md: LLM output is untrusted), and
// a failure here never breaks the pack: it says what is missing instead.

import { mapLimit } from '../core/concurrency';
import { type AiCallStat, type Decision, type GatheredContext, type Pack, type PackAi, type SourceDoc } from '../core/handoff';
import { costUsd, describeLlmError, isCutOff, llmLimitNote, toolArguments, type ChatRequest, type LlmClient, type ModelPrice } from '../core/llm';
import { summaryInput, verifySummary, type LineDrop } from '../core/summaryGrounding';
import { MIN_QUOTE_CHARS, normaliseForMatch } from '../core/text';
import { authoredBy, batchDocuments, numberDecisions, verifyDecisions, type RejectReason } from '../core/verifyDecisions';
import { decisionsRequest, DECISIONS_TOOL } from './prompts/decisions';
import { summaryRequest, SUMMARY_TOOL } from './prompts/summary';

export const EXTRACT_MODEL = 'claude-haiku-5-5';
export const SUMMARY_MODEL = 'claude-sonnet-5-5';
/** About 6k tokens of documents per extraction call. */
export const BATCH_CHARS = 24_000;
const CONCURRENCY = 3;
/** The consumer times out at 300 s; leave room to store the result. */
const SUMMARY_DEADLINE_MS = 200_000;

export interface AiOptions {
  llm: LlmClient;
  reason?: string;
  /** Development only: inject fabricated decisions and summary lines, and prove the checks drop them. */
  selfTest?: boolean;
  log?: (event: Record<string, unknown>) => void;
  clock?: () => number;
}

/** Marks injected fakes so a leak is easy to spot. */
export const SELF_TEST_MARK = 'SELFTEST';

function count<T extends string>(xs: readonly T[]): Partial<Record<T, number>> {
  const out: Partial<Record<T, number>> = {};
  for (const x of xs) out[x] = (out[x] ?? 0) + 1;
  return out;
}

function fakeDecisions(batch: ReadonlyArray<{ ref: string; doc: SourceDoc }>): unknown[] {
  const first = batch[0];
  const realQuote = normaliseForMatch(first.doc.text).slice(0, 120);
  const fakes: unknown[] = [
    // Paraphrase that isn't in the document.
    { documentRef: first.ref, decision: `${SELF_TEST_MARK}: invented decision`, quote: 'We agreed to move every payment to a brand new provider next week, starting on Monday.' },
    // A real quote under a document the model was never given.
    { documentRef: 'D999', decision: `${SELF_TEST_MARK}: unknown document`, quote: realQuote },
  ];
  // A real quote attributed to a different document in the batch.
  const other = batch.find((b) => b.ref !== first.ref && !normaliseForMatch(b.doc.text).includes(realQuote));
  if (other) fakes.push({ documentRef: other.ref, decision: `${SELF_TEST_MARK}: wrong document`, quote: realQuote });
  return realQuote.length >= MIN_QUOTE_CHARS ? fakes : fakes.slice(0, 1);
}

const FAKE_LINES = [
  { text: `${SELF_TEST_MARK}: PHXZ-9999 is already finished.`, refs: ['I1'] },
  { text: `${SELF_TEST_MARK}: hand everything to the platform team.`, refs: ['I999'] },
  { text: `${SELF_TEST_MARK}: a line that cites nothing.`, refs: [] },
];

export async function runAi(ctx: GatheredContext, pack: Pack, opts: AiOptions): Promise<PackAi> {
  const clock = opts.clock ?? Date.now;
  const log = opts.log ?? (() => undefined);
  const started = clock();
  const person = ctx.subject.name;
  const subjectId = ctx.subject.accountId;
  const calls: AiCallStat[] = [];
  const notes: string[] = [];
  let prices: Record<string, ModelPrice> = {};
  try {
    prices = (await opts.llm.prices?.()) ?? {};
  } catch {
    // Cost logging only.
  }

  /** One LLM call with its stats; returns the tool arguments or throws. */
  async function call(task: AiCallStat['task'], req: ChatRequest, tool: string, extra: Record<string, unknown>): Promise<Record<string, unknown>> {
    const t = clock();
    const stat: AiCallStat = { task, model: req.model, ms: 0, ok: false };
    calls.push(stat);
    try {
      const res = await opts.llm.chat(req);
      stat.ms = clock() - t;
      stat.inputTokens = res.usage?.input_tokens ?? 0;
      stat.outputTokens = res.usage?.output_tokens ?? 0;
      const usd = costUsd(prices[req.model], stat.inputTokens, stat.outputTokens);
      if (usd !== undefined) stat.usd = usd;
      const finish = res.choices?.[0]?.finish_reason;
      if (finish) stat.finish = finish;
      // A reply cut off at the limit can parse into a partial object: never treat it as a complete answer.
      if (isCutOff(finish)) throw new Error(`The reply was cut off at the ${req.max_completion_tokens}-token limit.`);
      const args = toolArguments(res, tool);
      if (!args) throw new Error(`The model didn't call ${tool} (finish: ${finish ?? 'unknown'}).`);
      stat.ok = true;
      return args;
    } catch (e) {
      stat.ms = clock() - t;
      stat.error = describeLlmError(e);
      throw e;
    } finally {
      log({ event: 'ai.call', task, model: req.model, ...extra, ok: stat.ok, ms: stat.ms, in: stat.inputTokens, out: stat.outputTokens, usd: stat.usd, finish: stat.finish, ...(stat.error ? { error: stat.error } : {}) });
    }
  }

  // Decisions ------------------------------------------------------------------------------------------
  let decisions: Decision[] = [];
  let decisionsStatus: PackAi['decisionsStatus'] = 'ok';
  let rejectedCount = 0;
  const mine = (ctx.documents ?? []).filter((d) => authoredBy(d, subjectId) && d.text.trim().length >= MIN_QUOTE_CHARS);
  if (!ctx.documents) {
    decisionsStatus = 'skipped';
    notes.push('This pack was gathered before Baton read comments and pages. Rebuild it to find decisions.');
  } else if (mine.length) {
    let n = 0;
    const batches = batchDocuments(mine, BATCH_CHARS).map((b) => b.map((doc) => ({ ref: `D${++n}`, doc })));
    const injected = { decisions: 0 };
    const results = await mapLimit(batches, CONCURRENCY, async (batch, bi) => {
      try {
        const args = await call('decisions', decisionsRequest(EXTRACT_MODEL, person, batch), DECISIONS_TOOL.function.name, { batch: bi + 1, of: batches.length, docs: batch.length });
        let proposals = args.decisions;
        if (opts.selfTest && bi === 0) {
          const fakes = fakeDecisions(batch);
          injected.decisions = fakes.length;
          proposals = [...(Array.isArray(proposals) ? proposals : []), ...fakes];
        }
        return { ok: true as const, ...verifyDecisions(proposals, new Map(batch.map((b) => [b.ref, b.doc])), subjectId) };
      } catch {
        return { ok: false as const, kept: [], rejected: [] };
      }
    });
    const failed = results.filter((r) => !r.ok).length;
    const merged = numberDecisions(results.map((r) => r.kept), mine.map((d) => d.id));
    const keyItem = new Map(Object.values(pack.sections).flat().filter((i) => i.key).map((i) => [i.key!, i.id]));
    decisions = merged.decisions.map((d) => (d.key && !d.itemId && keyItem.has(d.key) ? { ...d, itemId: keyItem.get(d.key)! } : d));
    const rejected = results.flatMap((r) => r.rejected);
    const leaked = decisions.filter((d) => d.decision.startsWith(SELF_TEST_MARK)).length;
    rejectedCount = rejected.length - (injected.decisions - leaked);
    if (opts.selfTest) {
      log({ event: 'ai.selftest', part: 'decisions', injected: injected.decisions, leaked });
      // Never show an injected fake, even if a check regressed.
      decisions = decisions.filter((d) => !d.decision.startsWith(SELF_TEST_MARK));
    }
    log({
      event: 'ai.decisions',
      documents: mine.length,
      batches: batches.length,
      failedBatches: failed,
      kept: decisions.length,
      rejected: count(rejected.map((r) => r.reason) as RejectReason[]),
      ...(opts.selfTest ? { injected: injected.decisions } : {}),
      duplicates: merged.duplicates,
    });
    if (failed === batches.length) {
      decisionsStatus = 'failed';
      const error = calls.find((c) => c.task === 'decisions' && c.error)?.error;
      notes.push(llmLimitNote(error) ?? `Decisions couldn't be extracted: ${error ?? 'the AI call failed'}.`);
    } else if (failed) {
      notes.push(`Some comments and pages couldn't be read for decisions (${failed} of ${batches.length} batches failed).`);
    }
  }

  // Summary --------------------------------------------------------------------------------------------
  let summaryStatus: PackAi['summaryStatus'] = 'ok';
  let summary: PackAi['summary'];
  if (clock() - started > SUMMARY_DEADLINE_MS) {
    summaryStatus = 'skipped';
    notes.push('The AI summary was skipped: finding decisions took too long.');
  } else {
    const input = summaryInput(pack, decisions, opts.reason);
    try {
      const args = await call('summary', summaryRequest(SUMMARY_MODEL, person, input.data), SUMMARY_TOOL.function.name, { refs: input.refs.size });
      if (opts.selfTest) args.overview = [...(Array.isArray(args.overview) ? args.overview : []), ...FAKE_LINES];
      const v = verifySummary(args, input);
      const leaked = [...v.overview, ...v.risks].filter((l) => l.text.startsWith(SELF_TEST_MARK)).length;
      if (opts.selfTest) {
        log({ event: 'ai.selftest', part: 'summary', injected: FAKE_LINES.length, leaked });
        v.overview = v.overview.filter((l) => !l.text.startsWith(SELF_TEST_MARK));
      }
      log({ event: 'ai.summary', overview: v.overview.length, risks: v.risks.length, dropped: count(v.dropped as LineDrop[]), ...(opts.selfTest ? { injected: FAKE_LINES.length } : {}) });
      if (!v.overview.length && !v.risks.length) {
        log({ event: 'ai.summary.empty', keys: Object.keys(args), overviewType: Array.isArray(args.overview) ? 'array' : typeof args.overview });
        summaryStatus = 'failed';
        notes.push("The AI summary didn't pass Baton's checks, so it isn't shown.");
      } else summary = { overview: v.overview, risks: v.risks };
    } catch {
      summaryStatus = 'failed';
      const error = calls.find((c) => c.task === 'summary' && c.error)?.error;
      const limit = llmLimitNote(error);
      if (!limit) notes.push(`AI summary unavailable: ${error ?? 'the AI call failed'}.`);
      else if (!notes.includes(limit)) notes.push(limit);
    }
  }

  // Decisions that ran (even if they found none) or a summary count as something shown.
  const shown = Boolean(summary) || decisionsStatus === 'ok';
  const allOk = decisionsStatus === 'ok' && summaryStatus === 'ok' && notes.length === 0;
  const inputTokens = calls.reduce((a, c) => a + (c.inputTokens ?? 0), 0);
  const outputTokens = calls.reduce((a, c) => a + (c.outputTokens ?? 0), 0);
  const priced = calls.every((c) => c.usd !== undefined || (!c.inputTokens && !c.outputTokens));
  return {
    status: allOk ? 'ready' : shown ? 'partial' : 'unavailable',
    startedAt: pack.ai?.startedAt ?? new Date(started).toISOString(),
    finishedAt: new Date(clock()).toISOString(),
    decisionsStatus,
    decisions,
    documents: mine.length,
    rejected: Math.max(0, rejectedCount),
    summaryStatus,
    ...(summary ? { summary } : {}),
    ...(notes.length ? { note: notes.join(' ') } : {}),
    calls,
    inputTokens,
    outputTokens,
    ...(priced && calls.length ? { usd: Number(calls.reduce((a, c) => a + (c.usd ?? 0), 0).toFixed(5)) } : {}),
  };
}
