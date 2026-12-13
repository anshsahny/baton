// Phase 0 Spike E only (throwaway): Forge LLM round trips, shared by the resolver and the async consumer.
import { chat, list } from '@forge/llm';

const CREDIT_USD = { input: 0.1, output: 0.5 }; // Forge LLMs pricing page, 2026-12-13

// Synthetic ~5k-token handover notes with a known set of decisions (no real data).
const TOPICS = ['payments retry job', 'release train', 'on-call rota', 'search indexing', 'mobile login', 'audit export', 'billing alerts', 'data retention', 'API rate limits', 'design tokens', 'staging refresh', 'incident reviews'];
export function buildDoc() {
  const sections = TOPICS.map((topic, i) => {
    const filler = Array.from({ length: 9 }, (_, k) => `Note ${k + 1} on the ${topic}: the team reviewed current status, open questions, owners and the timeline, and agreed to keep the existing dashboard as the single source of truth for progress on this item.`).join(' ');
    const decision = i % 3 === 2 ? `We discussed changing how the ${topic} works but did not reach a decision.` : `Decision: we will hand the ${topic} to the platform team by the end of sprint ${i + 20}.`;
    return `## Section S${i + 1}: ${topic}\n${filler}\n${decision}\n`;
  });
  return { sourceId: 'synthetic-handover-notes', text: `# Handover notes (synthetic)\n\n${sections.join('\n')}` };
}
export const EXPECTED_DECISIONS = TOPICS.filter((_, i) => i % 3 !== 2).length;

const EXTRACT_TOOL = {
  type: 'function',
  function: {
    name: 'record_decisions',
    description: 'Record every decision stated in the document. Do not record discussions that did not reach a decision.',
    parameters: {
      type: 'object',
      properties: {
        decisions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: 'One short sentence in your own words.' },
              quote: { type: 'string', description: 'The exact sentence from the document, copied verbatim, character for character.' },
              sectionId: { type: 'string', description: 'The section id, for example S1.' },
            },
            required: ['summary', 'quote', 'sectionId'],
          },
        },
      },
      required: ['decisions'],
    },
  },
};

let pricingCache = null;
async function pricing() {
  if (!pricingCache) {
    const { models } = await list();
    pricingCache = Object.fromEntries(models.map((m) => [m.model, m]));
  }
  return pricingCache;
}

export async function listModels() {
  const t = Date.now();
  try {
    const p = await pricing();
    return { ms: Date.now() - t, models: Object.values(p).map((m) => ({ model: m.model, status: m.status, class: m.class, in: m.pricing?.inputCreditsPerMillionTokens, out: m.pricing?.outputCreditsPerMillionTokens })) };
  } catch (e) {
    return { ms: Date.now() - t, error: describeError(e) };
  }
}

function describeError(e) {
  return { name: e?.name, message: String(e?.message || e).slice(0, 400), status: e?.status, code: e?.code, traceId: e?.traceId };
}

async function cost(model, usage) {
  try {
    const m = (await pricing())[model];
    if (!m || !usage) return null;
    const inCredits = ((usage.input_tokens || 0) / 1e6) * m.pricing.inputCreditsPerMillionTokens;
    const outCredits = ((usage.output_tokens || 0) / 1e6) * m.pricing.outputCreditsPerMillionTokens;
    return Number((inCredits * CREDIT_USD.input + outCredits * CREDIT_USD.output).toFixed(5));
  } catch {
    return null;
  }
}

export async function runTask(task, model) {
  const t = Date.now();
  try {
    if (task === 'ping') {
      const res = await chat({ model, max_completion_tokens: 20, messages: [{ role: 'user', content: 'Reply with the single word OK.' }] });
      const text = res.choices?.[0]?.message?.content;
      return { task, model, ms: Date.now() - t, usage: res.usage, finish: res.choices?.[0]?.finish_reason, text: typeof text === 'string' ? text.slice(0, 50) : text, usd: await cost(model, res.usage) };
    }
    // task === 'extract': forced tool call with verbatim quotes, then verify quotes against the source
    const doc = buildDoc();
    const res = await chat({
      model,
      max_completion_tokens: 2000,
      tools: [EXTRACT_TOOL],
      tool_choice: { type: 'function', function: { name: 'record_decisions' } },
      messages: [
        { role: 'system', content: 'You extract decisions from handover notes. Quotes must be copied verbatim from the document.' },
        { role: 'user', content: `Document id: ${doc.sourceId}\n\n${doc.text}` },
      ],
    });
    const call = res.choices?.[0]?.message?.tool_calls?.[0];
    let args = call?.function?.arguments;
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        args = { parseError: args.slice(0, 300) };
      }
    }
    const decisions = Array.isArray(args?.decisions) ? args.decisions : [];
    const verified = decisions.filter((d) => typeof d.quote === 'string' && d.quote.length > 0 && doc.text.includes(d.quote));
    return {
      task,
      model,
      ms: Date.now() - t,
      usage: res.usage,
      finish: res.choices?.[0]?.finish_reason,
      docChars: doc.text.length,
      toolCalled: call?.function?.name,
      argumentsType: typeof call?.function?.arguments,
      decisions: decisions.length,
      expected: EXPECTED_DECISIONS,
      quotesVerified: verified.length,
      failedQuotes: decisions.filter((d) => !verified.includes(d)).map((d) => String(d.quote).slice(0, 160)),
      sample: decisions.slice(0, 2),
      usd: await cost(model, res.usage),
    };
  } catch (e) {
    return { task, model, ms: Date.now() - t, error: describeError(e) };
  }
}
