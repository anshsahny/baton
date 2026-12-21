// Helpers for Forge LLM responses. Pure: no Forge imports.

/**
 * Message content can be a string or an array of parts (Spike E), so read both. Unknown part
 * shapes are ignored rather than trusted.
 */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') return (part as { text: string }).text;
      return '';
    })
    .join('');
}

/** The slice of `@forge/llm` Baton uses, so prompts and pipelines can be tested without Forge. */
export interface ChatTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatRequest {
  model: string;
  max_completion_tokens: number;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  tools?: ChatTool[];
  tool_choice?: { type: 'function'; function: { name: string } };
}

export interface ChatResult {
  choices?: Array<{ finish_reason?: string; message?: { content?: unknown; tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }> } }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export interface ModelPrice {
  inputCreditsPerMillionTokens: number;
  outputCreditsPerMillionTokens: number;
}

export interface LlmClient {
  chat(req: ChatRequest): Promise<ChatResult>;
  /** Model id → credit rates (`list()`); optional, for cost logging only. */
  prices?(): Promise<Record<string, ModelPrice>>;
}

/**
 * Arguments of the named tool call. Spike E: they arrive as a JSON string although the SDK type says
 * object, so accept both. Undefined when the tool wasn't called or the JSON doesn't parse.
 */
export function toolArguments(res: ChatResult, name: string): Record<string, unknown> | undefined {
  const call = res.choices?.[0]?.message?.tool_calls?.find((c) => c.function?.name === name);
  let args = call?.function?.arguments;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      return undefined;
    }
  }
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : undefined;
}

/** Anthropic-style finish reasons (Spike E: `end_turn`, `tool_use`); `length` in case the OpenAI-style one appears. */
export const isCutOff = (finish: string | undefined) => finish === 'max_tokens' || finish === 'length';

/** Forge LLMs pricing page (2026-12-13): USD per credit. */
export const CREDIT_USD = { input: 0.1, output: 0.5 } as const;

export function costUsd(price: ModelPrice | undefined, inputTokens: number, outputTokens: number): number | undefined {
  if (!price) return undefined;
  const credits = { in: (inputTokens / 1e6) * price.inputCreditsPerMillionTokens, out: (outputTokens / 1e6) * price.outputCreditsPerMillionTokens };
  return Number((credits.in * CREDIT_USD.input + credits.out * CREDIT_USD.output).toFixed(5));
}

/**
 * What to tell the reader when a Forge LLM limit stopped the AI part, from `describeLlmError`'s text; otherwise undefined.
 * Limits (developer.atlassian.com/platform/forge/limits-llm, 2026-12-20), all answered with HTTP 429: 100 requests a minute
 * per site, 500,000 tokens a minute per site and model, and $1.00 of usage an hour for an app that isn't a paid Marketplace
 * app, shared by all its environments and installations.
 */
export function llmLimitNote(error: string | undefined): string | undefined {
  if (!error) return undefined;
  if (/USAGE_QUOTA_EXCEEDED/i.test(error)) {
    return "Baton has used this hour's AI allowance on Atlassian, which every site using Baton shares. Rebuild the pack after the start of the next hour (UTC) to add the summary and decisions.";
  }
  if (/HTTP 429|RATE_LIMIT_EXCEEDED|TOKEN_LIMIT_EXCEEDED/i.test(error)) return 'The AI on Atlassian was busy. Rebuild the pack in a minute to add the summary and decisions.';
  return undefined;
}

/** A short, log-safe description of an LLM failure (never includes the prompt). */
export function describeLlmError(e: unknown): string {
  const err = e as { name?: string; message?: string; status?: number; code?: string } | undefined;
  const parts = [err?.name && err.name !== 'Error' ? err.name : undefined, err?.status ? `HTTP ${err.status}` : undefined, err?.code, String(err?.message ?? e)];
  return parts.filter(Boolean).join(': ').slice(0, 300);
}
