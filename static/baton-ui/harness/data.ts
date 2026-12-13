// Dev-only preview data: the same fictional Phoenix Payments workspace the tests use, run through the
// real pack builder and the real AI pipeline (with a scripted model), so every screen shows realistic
// content without a Forge site. Never part of the production build (see vite.config.ts).

import { runAi } from '../../../src/ai/analyse';
import { GATHER_STEPS, packSummary, pendingAi, type GatherStepState, type Pack } from '../../../src/core/handoff';
import type { ChatRequest } from '../../../src/core/llm';
import { buildPack } from '../../../src/core/pack';
import { applyReviewChanges, emptyReview, type Review } from '../../../src/core/review';
import type { HandoffView, Person } from '../../../src/shared/defs';
import { DECISION_COMMENT_IDS, demoDocuments, fakeLlm, toolResponse } from '../../../test/aiFixtures';
import { ADA, ALANA, CASSI, demoContext, ME, NOW } from '../../../test/handoffContext';

export const SUBJECT = ME;
export const PEOPLE: Person[] = [ME, ADA, ALANA, CASSI, { accountId: 'acc-dev', name: 'Devon Okafor' }, { accountId: 'acc-mira', name: 'Mira Chen' }, { accountId: 'acc-noah', name: 'Noah Williams' }];

export const IDS = {
  review: '11111111-1111-4111-8111-111111111111',
  gathering: '22222222-2222-4222-8222-222222222222',
  failed: '33333333-3333-4333-8333-333333333333',
  older: '44444444-4444-4444-8444-444444444444',
  live: '55555555-5555-4555-8555-555555555555',
  missing: '66666666-6666-4666-8666-666666666666',
};

const STEP_SUMMARY: Record<string, { summary: string; ms: number }> = {
  graph: { summary: '15 items from 7 of 7 graph queries', ms: 2400 },
  jira: { summary: '5 open items (1 not in Teamwork Graph yet), 4 items in their epics, 3 epics and linked items', ms: 1700 },
  knowledge: { summary: 'Editors of 2 of 2 pages (2 from page history); members of 1 of 1 teams', ms: 900 },
  people: { summary: '3 possible successors looked up; workload known for 3', ms: 1100 },
  documents: { summary: '16 of their comments on 9 items and 8 of their pages to read for decisions (21k characters)', ms: 800 },
};

export function steps(done: number): GatherStepState[] {
  return GATHER_STEPS.map((s, n) => (n < done ? { id: s.id, status: 'done', ...STEP_SUMMARY[s.id] } : { id: s.id, status: 'pending' }));
}

const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();

const docs = demoDocuments(ME.accountId);
const decisionTexts = new Set(docs.filter((d) => DECISION_COMMENT_IDS.includes(d.id)).map((d) => d.text));
const sentences = (t: string) => t.split(/(?<=[.!?])\s+/);

/** A scripted model: records each seeded decision (first sentence as the quote) and writes a short, grounded summary. */
const model = (req: ChatRequest) => {
  if (req.tools?.[0].function.name === 'write_summary') {
    const data = JSON.parse(String(req.messages[1].content)) as {
      items: Array<{ ref: string; section: string; title: string; status?: string; suggestedSuccessor?: string }>;
      risks: Array<{ ref: string; title: string; items: string[] }>;
      decisions: Array<{ ref: string; decision: string }>;
    };
    const open = data.items.filter((i) => i.section === 'Open work');
    const pages = data.items.filter((i) => i.section === 'Knowledge owned');
    const none = data.items.filter((i) => i.suggestedSuccessor === 'none found');
    const overview = [
      { text: `Sam owns ${open.length} open work items in Phoenix Payments, most of them on card payment retries.`, refs: open.map((i) => i.ref) },
      ...(data.decisions.length ? [{ text: `Sam recorded ${data.decisions.length} decisions in comments, including the retry schedule and the reconciliation cut-off.`, refs: data.decisions.slice(0, 4).map((d) => d.ref) }] : []),
      ...(pages.length ? [{ text: `Sam wrote the runbook and the retry policy that others follow; both need a new owner.`, refs: pages.map((i) => i.ref) }] : []),
      none.length ? { text: `${none.length} items have no suggested successor, so someone has to be chosen for them.`, refs: none.map((i) => i.ref) } : { text: 'Every item has a suggested successor.', refs: data.items.slice(0, 2).map((i) => i.ref) },
    ];
    const risks = data.risks.slice(0, 2).map((r) => ({ text: `${r.title}.`, refs: [r.ref, ...r.items] }));
    return toolResponse('write_summary', { overview, risks }, { input_tokens: 4200, output_tokens: 610 });
  }
  const found = [...String(req.messages[1].content).matchAll(/<document id="(D\d+)"[^>]*>\n([\s\S]*?)\n<\/document>/g)].filter(([, , text]) => decisionTexts.has(text));
  const decisions = found.map(([, ref, text]) => {
    const [first, second] = sentences(text);
    const decision = first.replace(/^Decision:\s*/i, '').replace(/\.$/, '');
    return { documentRef: ref, decision: decision[0].toUpperCase() + decision.slice(1), ...(second ? { rationale: second } : {}), quote: first };
  });
  return toolResponse('record_decisions', { decisions }, { input_tokens: 5100, output_tokens: 900 });
};

export async function buildDemo(): Promise<{ ready: Pack; pending: Pack }> {
  const ctx = demoContext({ documents: docs });
  const pack = buildPack(ctx, { now: NOW, lastDay: '2026-12-19' });
  const pending: Pack = { ...pack, ai: pendingAi(NOW) };
  const ai = await runAi(ctx, pending, { llm: fakeLlm(model), reason: 'Going on leave' });
  return { ready: { ...pack, ai }, pending };
}

export function view(id: string, subject: Person, over: Partial<HandoffView>): HandoffView {
  return { id, subject, reason: 'leave', status: 'ready', createdAt: ago(4), updatedAt: ago(3), steps: steps(5), ...over };
}

export function listViews(ready: Pack): HandoffView[] {
  return [
    view(IDS.gathering, ADA, { reason: 'team-change', status: 'gathering', createdAt: ago(1), steps: steps(2) }),
    view(IDS.review, ME, { lastDay: '2026-12-19', summary: packSummary(ready) }),
    view(IDS.failed, CASSI, { reason: 'other', status: 'failed', createdAt: ago(60 * 26), failure: 'Analysis stopped: the gathered data was too large to store.' }),
    view(IDS.older, ALANA, { reason: 'departure', lastDay: '2026-12-11', createdAt: ago(60 * 24 * 9), summary: { ...packSummary(ready), highRisks: 0, risks: 2 } }),
  ];
}

export class ReviewStore {
  private reviews = new Map<string, Review>();
  get(id: string) {
    return this.reviews.get(id) ?? emptyReview();
  }
  save(id: string, pack: Pack, changes: { items?: unknown; decisions?: unknown }) {
    const r = applyReviewChanges(pack, this.get(id), changes, new Date());
    if ('review' in r) this.reviews.set(id, r.review);
    return r;
  }
}
