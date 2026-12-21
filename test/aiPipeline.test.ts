import { describe, expect, it } from 'vitest';
import { BATCH_CHARS, runAi, SELF_TEST_MARK } from '../src/ai/analyse';
import { pendingAi, type GatheredContext, type Pack, type SourceDoc } from '../src/core/handoff';
import type { ChatRequest } from '../src/core/llm';
import { buildPack } from '../src/core/pack';
import { normaliseForMatch } from '../src/core/text';
import { DECISION_COMMENT_IDS, demoDocuments, fakeLlm, toolResponse } from './aiFixtures';
import { demoContext, ME, NOW } from './handoffContext';

/** `null`: a context gathered before Phase 4, with no documents at all. */
function setup(documents: SourceDoc[] | null = demoDocuments(ME.accountId)) {
  const ctx = demoContext(documents === null ? {} : { documents });
  const pack: Pack = buildPack(ctx, { now: NOW });
  pack.ai = pendingAi(NOW);
  return { ctx, pack, docs: documents ?? [] };
}

/** Documents in a decisions request: ref → text. */
function docsIn(req: ChatRequest): Map<string, string> {
  return new Map([...String(req.messages[1].content).matchAll(/<document id="(D\d+)"[^>]*>\n([\s\S]*?)\n<\/document>/g)].map((m) => [m[1], m[2]]));
}

/** A well-behaved model: quotes the first sentence of every seeded decision comment it is given. */
function goodModel(docs: NonNullable<GatheredContext['documents']>, summary: unknown = { overview: [{ text: 'Most work is in progress.', refs: ['I1'] }, { text: 'Invented.', refs: ['I999'] }], risks: [{ text: 'Plan the handover of the top risk.', refs: ['R1'] }] }) {
  const decisionTexts = new Set(docs.filter((d) => DECISION_COMMENT_IDS.includes(d.id)).map((d) => d.text));
  return (req: ChatRequest) => {
    if (req.tools?.[0].function.name === 'write_summary') return toolResponse('write_summary', summary, { input_tokens: 2000, output_tokens: 300 });
    const decisions = [...docsIn(req)].filter(([, text]) => decisionTexts.has(text)).map(([ref, text]) => ({ documentRef: ref, decision: `Decision in ${ref}`, quote: text.split(/(?<=\.)\s/)[0] }));
    return toolResponse('record_decisions', { decisions });
  };
}

describe('runAi', () => {
  it('finds the seeded decisions, verifies them and writes a grounded summary', async () => {
    const { ctx, pack, docs } = setup();
    const llm = fakeLlm(goodModel(docs));
    const events: Array<Record<string, unknown>> = [];
    const ai = await runAi(ctx, pack, { llm, log: (e) => events.push(e) });

    // 7 of the 8 seeded decision comments are the subject's (C8 is someone else's in the fixture).
    expect(ai.decisions).toHaveLength(7);
    expect(ai.decisions.map((d) => d.id)).toEqual(['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7']);
    for (const d of ai.decisions) expect(normaliseForMatch(docs.find((x) => x.id === d.sourceId)!.text)).toContain(d.quote);
    // Comments on items in the pack link to them.
    expect(ai.decisions.find((d) => d.key === 'PHX-5')?.itemId).toBe(pack.sections.openWork.find((i) => i.key === 'PHX-5')?.id);

    expect(ai.summary?.overview.map((l) => l.text)).toEqual(['Most work is in progress.']);
    expect(ai.summary?.risks[0].refs[0].kind).toBe('risk');
    expect(ai.status).toBe('ready');
    expect(ai.note).toBeUndefined();
    expect(ai.calls.at(-1)).toMatchObject({ task: 'summary', model: 'claude-sonnet-5-5', ok: true, inputTokens: 2000, outputTokens: 300 });
    expect(ai.inputTokens).toBe(ai.calls.reduce((a, c) => a + (c.inputTokens ?? 0), 0));
    expect(ai.usd).toBeGreaterThan(0);
    expect(events.find((e) => e.event === 'ai.summary')).toMatchObject({ dropped: { 'unknown-ref': 1 } });
  });

  it('never sends someone else’s words to the model, and sends each document once within the batch size', async () => {
    const { ctx, pack, docs } = setup();
    const llm = fakeLlm(goodModel(docs));
    await runAi(ctx, pack, { llm });
    const extraction = llm.requests.filter((r) => r.tools?.[0].function.name === 'record_decisions');
    const sent = extraction.flatMap((r) => [...docsIn(r).values()]);
    const other = docs.find((d) => d.id === 'comment:C8')!;
    expect(sent).not.toContain(other.text);
    expect(sent).toHaveLength(docs.length - 1);
    for (const r of extraction) expect([...docsIn(r).values()].join('').length).toBeLessThanOrEqual(Math.max(BATCH_CHARS, ...docs.map((d) => d.text.length)));
    expect(extraction.every((r) => r.model === 'claude-haiku-5-5' && r.tool_choice?.function.name === 'record_decisions')).toBe(true);
  });

  it('degrades gracefully when the LLM is down: the pack is untouched and says why', async () => {
    const { ctx, pack } = setup();
    const before = JSON.stringify(pack.sections);
    const llm = fakeLlm(() => {
      throw Object.assign(new Error('Service unavailable'), { status: 503 });
    });
    const ai = await runAi(ctx, pack, { llm });
    expect(ai.status).toBe('unavailable');
    expect(ai.decisionsStatus).toBe('failed');
    expect(ai.summaryStatus).toBe('failed');
    expect(ai.decisions).toEqual([]);
    expect(ai.summary).toBeUndefined();
    expect(ai.note).toContain('HTTP 503');
    expect(JSON.stringify(pack.sections)).toBe(before);
  });

  // Forge LLM limits answer 429 (developer.atlassian.com/platform/forge/limits-llm). The hourly allowance is shared by every
  // site using Baton, so judges trying it at once could reach it: say what to do, once, without the raw code.
  it.each([
    ['FORGE_LLMS_USAGE_QUOTA_EXCEEDED', /^Baton has used this hour's AI allowance on Atlassian.*next hour \(UTC\)/],
    ['RATE_LIMIT_EXCEEDED', /^The AI on Atlassian was busy\. Rebuild the pack in a minute/],
    ['FORGE_LLMS_TOKEN_LIMIT_EXCEEDED', /^The AI on Atlassian was busy\./],
  ])('says what to do when a Forge LLM limit (%s) stops the AI part', async (code, note) => {
    const { ctx, pack } = setup();
    const llm = fakeLlm(() => {
      throw Object.assign(new Error('Limit exceeded'), { name: 'ForgeLlmAPIError', status: 429, code });
    });
    const ai = await runAi(ctx, pack, { llm });
    expect(ai.status).toBe('unavailable');
    expect(ai.note).toMatch(note);
    expect(ai.note).not.toContain(code);
    expect(ai.note!.match(/Rebuild the pack/g)).toHaveLength(1);
  });

  it('keeps decisions when only the summary fails', async () => {
    const { ctx, pack, docs } = setup();
    const good = goodModel(docs);
    const ai = await runAi(ctx, pack, {
      llm: fakeLlm((req) => {
        if (req.tools?.[0].function.name === 'write_summary') throw new Error('timeout');
        return good(req);
      }),
    });
    expect(ai.status).toBe('partial');
    expect(ai.decisions).toHaveLength(7);
    expect(ai.note).toMatch(/AI summary unavailable: timeout/);
  });

  it('treats a reply without the tool call as a failure, not as "no decisions"', async () => {
    const { ctx, pack } = setup();
    const ai = await runAi(ctx, pack, { llm: fakeLlm(() => ({ choices: [{ finish_reason: 'end_turn', message: { content: 'I found some decisions.' } }] })) });
    expect(ai.decisionsStatus).toBe('failed');
    expect(ai.calls.every((c) => !c.ok && /didn't call/.test(c.error ?? ''))).toBe(true);
  });

  it('says a summary that fails every check is unavailable instead of showing it', async () => {
    const { ctx, pack, docs } = setup();
    const ai = await runAi(ctx, pack, { llm: fakeLlm(goodModel(docs, { overview: [{ text: 'Made up.', refs: ['X1'] }], risks: [] })) });
    expect(ai.summaryStatus).toBe('failed');
    expect(ai.summary).toBeUndefined();
    expect(ai.status).toBe('partial');
  });

  it('handles older contexts and people with nothing written', async () => {
    const old = setup(null);
    const llmOld = fakeLlm(goodModel([]));
    const aiOld = await runAi(old.ctx, old.pack, { llm: llmOld });
    expect(aiOld.decisionsStatus).toBe('skipped');
    expect(llmOld.requests).toHaveLength(1);
    expect(aiOld.status).toBe('partial');

    const empty = setup([]);
    const llmEmpty = fakeLlm(goodModel([]));
    const aiEmpty = await runAi(empty.ctx, empty.pack, { llm: llmEmpty });
    expect(aiEmpty).toMatchObject({ status: 'ready', decisionsStatus: 'ok', documents: 0, decisions: [] });
    expect(llmEmpty.requests).toHaveLength(1);
  });

  it('self-test: injected fakes are all dropped and not counted against the model', async () => {
    const { ctx, pack, docs } = setup();
    const events: Array<Record<string, unknown>> = [];
    const ai = await runAi(ctx, pack, { llm: fakeLlm(goodModel(docs)), selfTest: true, log: (e) => events.push(e) });
    const selfTests = events.filter((e) => e.event === 'ai.selftest');
    expect(selfTests).toEqual([
      { event: 'ai.selftest', part: 'decisions', injected: 3, leaked: 0 },
      { event: 'ai.selftest', part: 'summary', injected: 3, leaked: 0 },
    ]);
    expect(JSON.stringify(ai)).not.toContain(SELF_TEST_MARK);
    expect(ai.rejected).toBe(0);
    expect(ai.decisions).toHaveLength(7);
  });
});

describe('runAi with replies cut off at the token limit', () => {
  it('fails that part with a clear note instead of showing a partial answer', async () => {
    const { ctx, pack, docs } = setup();
    const good = goodModel(docs);
    const ai = await runAi(ctx, pack, {
      llm: fakeLlm((req) => {
        const res = good(req);
        // Seen on the demo site: the summary stopped at exactly the output cap.
        if (req.tools?.[0].function.name === 'write_summary') return { ...res, choices: [{ ...res.choices![0], finish_reason: 'max_tokens' }] };
        return res;
      }),
    });
    expect(ai.summaryStatus).toBe('failed');
    expect(ai.note).toMatch(/cut off at the 4000-token limit/);
    expect(ai.calls.at(-1)).toMatchObject({ ok: false, finish: 'max_tokens' });
    expect(ai.decisions).toHaveLength(7);
    expect(ai.status).toBe('partial');
  });
});
