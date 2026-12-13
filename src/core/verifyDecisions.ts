// LLM output is untrusted (CLAUDE.md). A proposed decision is shown only if its quote is found word for
// word in a document the person wrote, and that document is one the model was actually given.
// Pure: no Forge imports.

import type { Decision, SourceDoc } from './handoff';
import { clip, findVerbatim, MAX_QUOTE_CHARS, MIN_QUOTE_CHARS, normaliseForMatch } from './text';

export type RejectReason = 'malformed' | 'unknown-document' | 'not-their-words' | 'quote-length' | 'quote-not-in-source' | 'duplicate';

export interface Rejection {
  reason: RejectReason;
  ref?: string;
  quote?: string;
}

/** Comments: the comment's author. Pages: the page's creator or current owner. */
export function authoredBy(doc: SourceDoc, accountId: string): boolean {
  return doc.authorId === accountId || (doc.kind === 'page' && doc.ownerId === accountId);
}

const MAX_DECISION_CHARS = 300;
const MAX_RATIONALE_CHARS = 400;

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined);

/**
 * `proposals`: the model's raw `decisions` array. `docs`: the refs the model was given (D1, D2…) → documents.
 * Kept decisions get ids later (`numberDecisions`).
 */
export function verifyDecisions(proposals: unknown, docs: ReadonlyMap<string, SourceDoc>, subjectId: string): { kept: Array<Omit<Decision, 'id'>>; rejected: Rejection[] } {
  const kept: Array<Omit<Decision, 'id'>> = [];
  const rejected: Rejection[] = [];
  if (!Array.isArray(proposals)) return { kept, rejected: proposals === undefined ? [] : [{ reason: 'malformed' }] };

  for (const p of proposals) {
    const o = typeof p === 'object' && p !== null ? (p as Record<string, unknown>) : {};
    const ref = text(o.documentRef);
    const decision = text(o.decision);
    const quote = text(o.quote);
    if (!ref || !decision || !quote) {
      rejected.push({ reason: 'malformed', ...(ref ? { ref } : {}) });
      continue;
    }
    const doc = docs.get(ref);
    if (!doc) {
      rejected.push({ reason: 'unknown-document', ref, quote: quote.slice(0, 120) });
      continue;
    }
    if (!authoredBy(doc, subjectId)) {
      rejected.push({ reason: 'not-their-words', ref, quote: quote.slice(0, 120) });
      continue;
    }
    const q = normaliseForMatch(quote).replace(/^["']+|["']+$/g, '');
    if (q.length < MIN_QUOTE_CHARS || q.length > MAX_QUOTE_CHARS) {
      rejected.push({ reason: 'quote-length', ref, quote: quote.slice(0, 120) });
      continue;
    }
    const found = findVerbatim(doc.text, quote);
    if (!found) {
      rejected.push({ reason: 'quote-not-in-source', ref, quote: quote.slice(0, 120) });
      continue;
    }
    if (kept.some((k) => k.sourceId === doc.id && (k.quote.includes(found) || found.includes(k.quote)))) {
      rejected.push({ reason: 'duplicate', ref, quote: quote.slice(0, 120) });
      continue;
    }
    const rationale = text(o.rationale);
    kept.push({
      decision: clip(decision, MAX_DECISION_CHARS).text,
      ...(rationale ? { rationale: clip(rationale, MAX_RATIONALE_CHARS).text } : {}),
      quote: found,
      sourceId: doc.id,
      sourceKind: doc.kind,
      sourceTitle: doc.title,
      ...(doc.key ? { key: doc.key } : {}),
      ...(doc.url ? { url: doc.url } : {}),
      ...(doc.itemId ? { itemId: doc.itemId } : {}),
      ...(doc.createdAt ? { createdAt: doc.createdAt } : {}),
    });
  }
  return { kept, rejected };
}

/** Merges batches: drops repeats across batches, then numbers them d1, d2… in document order. */
export function numberDecisions(batches: ReadonlyArray<ReadonlyArray<Omit<Decision, 'id'>>>, docOrder: readonly string[]): { decisions: Decision[]; duplicates: number } {
  const all: Array<Omit<Decision, 'id'>> = [];
  let duplicates = 0;
  for (const d of batches.flat()) {
    if (all.some((k) => k.sourceId === d.sourceId && (k.quote.includes(d.quote) || d.quote.includes(k.quote)))) duplicates++;
    else all.push(d);
  }
  const rank = new Map(docOrder.map((id, i) => [id, i]));
  const sorted = all.map((d, i) => ({ d, i })).sort((a, b) => (rank.get(a.d.sourceId) ?? 1e9) - (rank.get(b.d.sourceId) ?? 1e9) || a.i - b.i);
  return { decisions: sorted.map(({ d }, n) => ({ id: `d${n + 1}`, ...d })), duplicates };
}

/** Splits documents into batches of at most `maxChars` of text (a longer document goes alone). */
export function batchDocuments(docs: readonly SourceDoc[], maxChars: number): SourceDoc[][] {
  const batches: SourceDoc[][] = [];
  let cur: SourceDoc[] = [];
  let size = 0;
  for (const d of docs) {
    if (cur.length && size + d.text.length > maxChars) {
      batches.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(d);
    size += d.text.length;
  }
  if (cur.length) batches.push(cur);
  return batches;
}
