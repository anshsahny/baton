import { describe, expect, it } from 'vitest';
import { buildPack } from '../src/core/pack';
import { applyReviewChanges, effectiveReview, emptyReview, MAX_CHANGES, reviewableItems } from '../src/core/review';
import type { Pack } from '../src/core/handoff';
import { ADA, ALANA, demoContext, ME, NOW } from './handoffContext';

const pack: Pack = buildPack(demoContext(), { now: NOW });
pack.ai = {
  status: 'ready', startedAt: NOW.toISOString(), decisionsStatus: 'ok', documents: 2, rejected: 0, summaryStatus: 'ok', calls: [], inputTokens: 0, outputTokens: 0,
  decisions: [{ id: 'd1', decision: 'Cap retries.', quote: 'we cap retries at three attempts', sourceId: 'comment:1', sourceKind: 'comment', sourceTitle: 't', key: 'PHX-5' }],
};
const items = reviewableItems(pack);
const withSuggestion = items.find((i) => i.successors.length > 0)!;
const later = new Date('2026-12-14T16:00:00Z');

describe('effectiveReview', () => {
  it('defaults to handing over every item that needs an owner, to the top suggestion', () => {
    const r = effectiveReview(pack);
    expect(Object.keys(r.items)).toEqual(items.map((i) => i.id));
    expect(r.items[withSuggestion.id]).toEqual({ include: true, successor: { accountId: withSuggestion.successors[0].accountId, name: withSuggestion.successors[0].name }, changed: false });
    expect(r.totals.items).toBe(items.length);
    expect(r.totals.included).toBe(items.length);
    expect(r.totals.ready + r.totals.missingSuccessor).toBe(items.length);
    expect(r.decisions).toEqual({ d1: true });
  });

  it('never offers teams: they are context only', () => {
    expect(items.some((i) => i.type === 'team')).toBe(false);
  });

  it('applies the reviewer’s changes and recounts', () => {
    const [a, b] = items;
    const res = applyReviewChanges(pack, emptyReview(), { items: [{ itemId: a.id, include: false }, { itemId: b.id, successor: ALANA }], decisions: [{ decisionId: 'd1', include: false }] }, later);
    if ('error' in res) throw new Error(res.error);
    const r = effectiveReview(pack, res.review);
    expect(r.items[a.id]).toMatchObject({ include: false, changed: true });
    expect(r.items[b.id]).toEqual({ include: true, successor: ALANA, changed: true });
    expect(r.totals.included).toBe(items.length - 1);
    expect(r.decisions.d1).toBe(false);
    expect(res.review.updatedAt).toBe(later.toISOString());
  });

  it('lets the reviewer clear a suggestion, which then counts as missing', () => {
    const res = applyReviewChanges(pack, emptyReview(), { items: [{ itemId: withSuggestion.id, successor: null }] }, later);
    if ('error' in res) throw new Error(res.error);
    const before = effectiveReview(pack).totals.missingSuccessor;
    expect(effectiveReview(pack, res.review).totals.missingSuccessor).toBe(before + 1);
  });

  it('counts distinct people among included items only', () => {
    const changes = items.map((i, n) => ({ itemId: i.id, successor: n === 0 ? ALANA : ADA, include: n < 2 }));
    const res = applyReviewChanges(pack, emptyReview(), { items: changes }, later);
    if ('error' in res) throw new Error(res.error);
    expect(effectiveReview(pack, res.review).totals).toMatchObject({ included: 2, people: 2, ready: 2, missingSuccessor: 0 });
  });
});

describe('applyReviewChanges rejects bad input without saving anything', () => {
  const bad = (changes: { items?: unknown; decisions?: unknown }) => applyReviewChanges(pack, emptyReview(), changes, later);

  it('unknown items, decisions and teams', () => {
    expect(bad({ items: [{ itemId: 'nope', include: false }] })).toEqual({ error: 'That item is not in this pack.' });
    const team = pack.sections.commitments.find((i) => i.type === 'team');
    if (team) expect(bad({ items: [{ itemId: team.id, include: true }] })).toEqual({ error: 'That item is not in this pack.' });
    expect(bad({ decisions: [{ decisionId: 'd9', include: true }] })).toEqual({ error: 'That decision is not in this pack.' });
  });

  it('wrong types and malformed people', () => {
    expect(bad({ items: 'x' })).toEqual({ error: 'Changes must be lists.' });
    expect(bad({ items: [{ itemId: items[0].id, include: 'yes' }] })).toEqual({ error: 'Include must be true or false.' });
    expect(bad({ items: [{ itemId: items[0].id, successor: { accountId: 'a b"; DROP', name: 'x' } }] })).toEqual({ error: 'Choose a person from the list.' });
    expect(bad({ items: [{ itemId: items[0].id, successor: { accountId: 'acc-1', name: '' } }] })).toEqual({ error: 'Choose a person from the list.' });
    expect(bad({ decisions: [{ decisionId: 'd1' }] })).toEqual({ error: 'Include must be true or false.' });
  });

  it('handing over to the person who is leaving', () => {
    expect(bad({ items: [{ itemId: items[0].id, successor: ME }] })).toEqual({ error: `${ME.name} is the one handing over: choose someone else.` });
  });

  it('too many changes at once', () => {
    expect(bad({ items: Array.from({ length: MAX_CHANGES + 1 }, () => ({ itemId: items[0].id, include: true })) })).toEqual({ error: `At most ${MAX_CHANGES} changes at a time.` });
  });

  it('keeps earlier choices when adding new ones', () => {
    const first = applyReviewChanges(pack, emptyReview(), { items: [{ itemId: items[0].id, include: false }] }, later);
    if ('error' in first) throw new Error(first.error);
    const second = applyReviewChanges(pack, first.review, { items: [{ itemId: items[0].id, successor: ADA }] }, later);
    if ('error' in second) throw new Error(second.error);
    expect(second.review.items[items[0].id]).toEqual({ include: false, successor: ADA });
  });
});
