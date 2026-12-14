// Documents built from the demo workspace content (src/seed/fixtures/phoenix.json): the same comments
// and pages the seeder creates, so tests use realistic text without recorded personal data.

import phoenix from '../src/seed/fixtures/phoenix.json';
import type { SourceDoc } from '../src/core/handoff';
import type { ChatRequest, ChatResult, LlmClient } from '../src/core/llm';
import { storageToText } from '../src/core/text';

export const SUBJECT = 'subject-account-1';
export const OTHER = 'other-account-2';

interface FixtureIssue {
  id: string;
  summary: string;
}

const issues = phoenix.issues as FixtureIssue[];
/** The key the seeder gives an item: it creates them in fixture order, so E1–E4 are PHX-1…4 and S1 is PHX-5 (as on the demo site). */
export const keyOf = (issueId: string) => `PHX-${issues.findIndex((i) => i.id === issueId) + 1}`;

/** Every seeded comment and page as a document; `C8` is written by someone else, to test authorship. */
export function demoDocuments(subject = SUBJECT): SourceDoc[] {
  const comments: SourceDoc[] = phoenix.comments.map((c, n) => ({
    id: `comment:${c.id}`,
    kind: 'comment',
    title: issues.find((i) => i.id === c.issue)?.summary ?? c.issue,
    key: keyOf(c.issue),
    authorId: c.id === 'C8' ? OTHER : subject,
    createdAt: `2026-12-${String(10 + (n % 3)).padStart(2, '0')}T10:00:00.000Z`,
    text: c.body,
  }));
  const pages: SourceDoc[] = phoenix.pages.map((p) => ({
    id: `page:${p.id}`,
    kind: 'page',
    title: p.title,
    url: `https://example.atlassian.net/wiki/pages/${p.id}`,
    itemId: `ari:cloud:confluence:site:page/${p.id}`,
    authorId: subject,
    text: storageToText(p.body),
  }));
  return [...comments, ...pages];
}

export const DECISION_COMMENT_IDS = phoenix.comments.filter((c) => c.decision).map((c) => `comment:${c.id}`);

/** A chat response in the shape Spike E observed: content parts, arguments as a JSON string. */
export function toolResponse(name: string, args: unknown, usage = { input_tokens: 1000, output_tokens: 200 }): ChatResult {
  return {
    choices: [{ finish_reason: 'tool_use', message: { content: [], tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }] } }],
    usage,
  };
}

/** A fake LLM: answers by tool name; records every request. */
export function fakeLlm(answer: (req: ChatRequest, n: number) => ChatResult | Promise<ChatResult>): LlmClient & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return {
    requests,
    chat: async (req) => {
      requests.push(req);
      return answer(req, requests.length);
    },
    prices: async () => ({
      'claude-haiku-5-5': { inputCreditsPerMillionTokens: 10_000, outputCreditsPerMillionTokens: 10_000 },
      'claude-sonnet-5-5': { inputCreditsPerMillionTokens: 30_000, outputCreditsPerMillionTokens: 30_000 },
    }),
  };
}

/** Refs in a decisions request, in order: D1 → the document text it carries. */
export function refsIn(req: ChatRequest): string[] {
  return [...String(req.messages[1]?.content ?? '').matchAll(/<document id="(D\d+)"/g)].map((m) => m[1]);
}
