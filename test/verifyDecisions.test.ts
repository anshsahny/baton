import { describe, expect, it } from 'vitest';
import fixture from './fixtures/llm/decisions-hallucination.json';
import { toolArguments, type ChatResult } from '../src/core/llm';
import { normaliseForMatch } from '../src/core/text';
import { authoredBy, batchDocuments, numberDecisions, verifyDecisions } from '../src/core/verifyDecisions';
import { demoDocuments, OTHER, SUBJECT } from './aiFixtures';

const docs = demoDocuments();
const byId = new Map(docs.map((d) => [d.id, d]));
const refs = (m: Record<string, string>) => new Map(Object.entries(m).map(([ref, id]) => [ref, byId.get(id)!]));

describe('verifyDecisions with the injected-hallucination fixture', () => {
  const args = toolArguments(fixture.response as ChatResult, 'record_decisions');
  const { kept, rejected } = verifyDecisions(args?.decisions, refs(fixture.documents), SUBJECT);

  it('keeps exactly the real decisions', () => {
    expect(kept.map((d) => d.decision)).toEqual(fixture.expected.kept);
  });

  it('drops every fabricated, misattributed or malformed one, for the right reason', () => {
    const counts: Record<string, number> = {};
    for (const r of rejected) counts[r.reason] = (counts[r.reason] ?? 0) + 1;
    expect(counts).toEqual(fixture.expected.rejected);
    expect(kept.length + rejected.length).toBe((args?.decisions as unknown[]).length);
  });

  it('shows the source’s own words, which are always in the source', () => {
    for (const d of kept) expect(normaliseForMatch(byId.get(d.sourceId)!.text)).toContain(d.quote);
    // The model curled the apostrophes; the kept quote is the source's text.
    expect(kept[1].quote).toBe("We'll dedupe on the idempotency key before enqueuing; it's the smallest safe fix and doesn't need a schema change.");
    expect(kept[5].quote).toBe('Hard declines (do-not-honor, lost card, stolen card) are never retried.');
  });

  it('carries the source for display and linking', () => {
    expect(kept[0]).toMatchObject({ sourceId: 'comment:C1', sourceKind: 'comment', key: 'PHX-5' });
    expect(kept[4]).toMatchObject({ sourceId: 'page:P1', sourceKind: 'page', sourceTitle: 'ADR-001: Retry policy for soft-declined card payments', itemId: 'ari:cloud:confluence:site:page/P1' });
  });
});

describe('verifyDecisions edge cases', () => {
  const d1 = new Map([['D1', byId.get('comment:C1')!]]);

  it('rejects anything that is not a list of objects', () => {
    expect(verifyDecisions('nope', d1, SUBJECT).rejected).toEqual([{ reason: 'malformed' }]);
    expect(verifyDecisions(undefined, d1, SUBJECT)).toEqual({ kept: [], rejected: [] });
    expect(verifyDecisions([null, 3, { documentRef: 'D1', quote: 'x' }], d1, SUBJECT).rejected.map((r) => r.reason)).toEqual(['malformed', 'malformed', 'malformed']);
  });

  it('only accepts the person’s own words', () => {
    const quote = { documentRef: 'D1', decision: 'Cap retries.', quote: 'Decision: we cap retries at three attempts' };
    expect(verifyDecisions([quote], d1, SUBJECT).kept).toHaveLength(1);
    expect(verifyDecisions([quote], d1, OTHER).rejected[0].reason).toBe('not-their-words');
  });

  it('accepts pages they own but did not create', () => {
    const page = { ...byId.get('page:P1')!, authorId: OTHER, ownerId: SUBJECT };
    expect(authoredBy(page, SUBJECT)).toBe(true);
    expect(authoredBy({ ...page, kind: 'comment' }, SUBJECT)).toBe(false);
  });

  it('clips long paraphrases', () => {
    const { kept } = verifyDecisions([{ documentRef: 'D1', decision: 'word '.repeat(100), rationale: 'why '.repeat(200), quote: 'we cap retries at three attempts' }], d1, SUBJECT);
    expect(kept[0].decision.length).toBeLessThanOrEqual(300);
    expect(kept[0].rationale!.length).toBeLessThanOrEqual(400);
  });
});

describe('numberDecisions and batchDocuments', () => {
  it('drops repeats across batches and numbers in document order', () => {
    const a = { decision: 'A', quote: 'we cap retries at three attempts', sourceId: 'comment:C1', sourceKind: 'comment' as const, sourceTitle: 't' };
    const b = { decision: 'B', quote: 'We keep idempotency keys for 24 hours.', sourceId: 'comment:C7', sourceKind: 'comment' as const, sourceTitle: 't' };
    const { decisions, duplicates } = numberDecisions([[b], [a, { ...a, quote: 'cap retries at three' }]], ['comment:C1', 'comment:C7']);
    expect(decisions.map((d) => [d.id, d.decision])).toEqual([
      ['d1', 'A'],
      ['d2', 'B'],
    ]);
    expect(duplicates).toBe(1);
  });

  it('batches by characters, and a long document goes alone', () => {
    const mk = (id: string, n: number) => ({ ...docs[0], id, text: 'x'.repeat(n) });
    expect(batchDocuments([mk('a', 10), mk('b', 10), mk('c', 10)], 25).map((b) => b.map((d) => d.id))).toEqual([['a', 'b'], ['c']]);
    expect(batchDocuments([mk('a', 10), mk('big', 100), mk('c', 10)], 25).map((b) => b.map((d) => d.id))).toEqual([['a'], ['big'], ['c']]);
    expect(batchDocuments([], 25)).toEqual([]);
  });
});
