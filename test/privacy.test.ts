import { describe, expect, it } from 'vitest';
import { buildRadar } from '../src/core/busfactor';
import { contentFor, newExecution, planItems, type Execution } from '../src/core/execute';
import type { Decision, Pack } from '../src/core/handoff';
import { buildPack } from '../src/core/pack';
import { accountIdsIn, dropMentions, FORMER_USER, renamePeople, StoredPeople } from '../src/core/privacy';
import { ADA, ALANA, CASSI, demoContext, ME, NOW } from './handoffContext';
import { seededRadarInput } from './radarFixture';

const decision = (id: string, text: string, quote: string): Decision => ({ id, decision: text, quote, sourceId: `comment:${id}`, sourceKind: 'comment', sourceTitle: 'Retries', key: 'PHX-5' });

function packWithAi(): Pack {
  const pack = buildPack(demoContext(), { now: NOW });
  pack.ai = {
    status: 'ready', startedAt: NOW.toISOString(), decisionsStatus: 'ok', documents: 2, rejected: 0, summaryStatus: 'ok', calls: [], inputTokens: 0, outputTokens: 0,
    decisions: [decision('d1', 'Cap retries at three.', 'We cap retries at three attempts.'), decision('d2', 'Ada reviews every retry change.', 'From now on Ada Stone reviews these.')],
    summary: { overview: [{ text: 'Sam owns the card retry work.', refs: [] }, { text: 'Ada knows the payout job best.', refs: [] }], risks: [{ text: 'PHX-7 is due in two days.', refs: [] }] },
  };
  return pack;
}

function run(pack: Pack): Execution {
  const items = planItems(pack);
  return newExecution({ handoffId: '1576b75c-fc37-4389-8e9a-388e9d75da29', by: ME, subject: ME, reason: 'leave', now: NOW, project: { id: '1', key: 'PHX', name: 'Phoenix' }, space: null, items, content: contentFor(pack, undefined, items) });
}

const record = { createdBy: ME.accountId, subjectId: ALANA.accountId, subjectName: ALANA.name };
const everyone = [ADA, ALANA, CASSI, ME].map((p) => p.accountId).sort();

describe('accountIdsIn', () => {
  it('finds everyone in a pack, a run, a radar and a record', () => {
    const pack = packWithAi();
    expect([...accountIdsIn([pack, run(pack)])].sort()).toEqual(everyone);
    expect([...accountIdsIn(buildRadar(seededRadarInput(ME, [ADA, ALANA, CASSI], NOW, 'https://example.atlassian.net'), NOW))].sort()).toEqual(everyone);
    expect([...accountIdsIn(record)].sort()).toEqual([ALANA.accountId, ME.accountId]);
  });

  it('reads graph people, and never returns "unknown"', () => {
    expect([...accountIdsIn({ author: { id: 'ari:cloud:identity::user/557058:abc', name: 'X' }, page: { id: 'ari:cloud:confluence:s:page/1' }, by: 'unknown', who: { accountId: 'unknown', name: 'Unknown' } })]).toEqual(['557058:abc']);
  });
});

describe('renamePeople', () => {
  it('changes a name wherever it is stored and wherever it is mentioned', () => {
    const pack = packWithAi();
    expect(JSON.stringify(pack)).toContain(ADA.name);
    const next = renamePeople({ pack, exec: run(pack) }, new Map([[ADA.accountId, 'Ada Byron']]));
    const left = JSON.stringify(next, (k, v: unknown) => (k === 'quote' ? undefined : v));
    expect(left).not.toContain(ADA.name);
    expect(left).toContain('Ada Byron');
    expect(left).toContain(ALANA.name);
  });

  it('leaves quotes as they were written', () => {
    const next = renamePeople(packWithAi(), new Map([[ADA.accountId, 'Ada Byron']]));
    expect(next.ai!.decisions[1].quote).toBe('From now on Ada Stone reviews these.');
  });

  it('matches whole names only', () => {
    const stored = { a: { accountId: '1', name: 'Ana Li' }, b: { accountId: '2', name: 'Ana Lima' }, text: 'Ana Li and Ana Lima (Ana Li)' };
    expect(renamePeople(stored, new Map([['1', 'Ana Lee']]))).toEqual({ a: { accountId: '1', name: 'Ana Lee' }, b: { accountId: '2', name: 'Ana Lima' }, text: 'Ana Lee and Ana Lima (Ana Lee)' });
  });

  it('goes by the account when two people share a name', () => {
    const stored = { a: { accountId: '1', name: 'Sam Lee' }, b: { accountId: '2', name: 'Sam Lee' } };
    expect(renamePeople(stored, new Map([['1', FORMER_USER]]))).toEqual({ a: { accountId: '1', name: FORMER_USER }, b: { accountId: '2', name: 'Sam Lee' } });
  });

  it('handles names with pattern characters, and renames a record\'s subject', () => {
    expect(renamePeople({ p: { accountId: '1', name: 'J. (Jay) Doe+' }, t: 'Only J. (Jay) Doe+ knows' }, new Map([['1', 'Jay Doe']])).t).toBe('Only Jay Doe knows');
    expect(renamePeople(record, new Map([[ALANA.accountId, 'Alana P']])).subjectName).toBe('Alana P');
  });

  it('returns the same value when no name changes, so nothing is written again', () => {
    const pack = packWithAi();
    expect(renamePeople(pack, new Map([[ADA.accountId, ADA.name]]))).toBe(pack);
    expect(renamePeople(pack, new Map([['someone-else', 'X']]))).toBe(pack);
  });
});

describe('dropMentions', () => {
  it('drops AI lines and quotes that mention a closed account, by first or full name', () => {
    const pack = packWithAi();
    const out = dropMentions({ pack, exec: run(pack) }, new Set([ADA.accountId]));
    expect(out.pack.ai!.decisions.map((d) => d.id)).toEqual(['d1']);
    expect(out.pack.ai!.summary!.overview.map((l) => l.text)).toEqual(['Sam owns the card retry work.']);
    expect(out.pack.ai!.summary!.risks).toHaveLength(1);
    expect(out.exec.decisions.map((d) => d.id)).toEqual(['d1']);
    expect(out.exec.summary).toEqual(['Sam owns the card retry work.']);
    // Then nothing of the name is left.
    const erased = JSON.stringify(renamePeople(out, new Map([[ADA.accountId, FORMER_USER]])));
    expect(erased).not.toMatch(/\bAda\b/);
    expect(erased).toContain(FORMER_USER);
  });

  it('changes nothing for people who are not in it', () => {
    const stored = { pack: packWithAi() };
    expect(dropMentions(stored, new Set(['someone-else']))).toBe(stored);
    expect(dropMentions(stored, new Set())).toBe(stored);
  });
});

describe('StoredPeople', () => {
  it('reports each account once, with the oldest time its name was read', () => {
    const people = new StoredPeople();
    people.add('handoff:1', '2026-12-10T00:00:00Z', [ADA, ME]);
    people.add('handoff:2', '2026-12-01T00:00:00Z', [ADA]);
    people.add('radar:x:1', '2026-12-12T00:00:00Z', [ADA, CASSI]);
    expect(people.report()).toEqual([
      { accountId: ADA.accountId, updatedAt: '2026-12-01T00:00:00Z' },
      { accountId: ME.accountId, updatedAt: '2026-12-10T00:00:00Z' },
      { accountId: CASSI.accountId, updatedAt: '2026-12-12T00:00:00Z' },
    ]);
    expect([...people.placesOf([ADA.accountId])]).toEqual(['handoff:1', 'handoff:2', 'radar:x:1']);
  });

  it('stops reporting an account once it is erased, but not where its name or data is still stored', () => {
    const gone = { accountId: ADA.accountId, name: FORMER_USER };
    const people = new StoredPeople();
    people.add('handoff:1', '2026-12-10T00:00:00Z', [gone, ME]);
    expect(people.report().map((r) => r.accountId)).toEqual([ME.accountId]);
    // A handoff they started that couldn't be deleted last week.
    people.add('handoff:2', '2026-12-10T00:00:00Z', { ...record, createdBy: ADA.accountId });
    expect(people.report().map((r) => r.accountId)).toContain(ADA.accountId);
    expect([...people.placesOf([ADA.accountId])]).toEqual(['handoff:2']);
  });
});
