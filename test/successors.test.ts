import { describe, expect, it } from 'vitest';
import type { CandidateProfile } from '../src/core/handoff';
import { kindWeight, scoreItem, workloadAdjustment, type Signal } from '../src/core/successors';

const ME = 'acc-me';
const s = (accountId: string, kind: Signal['kind'], label: string = kind, count?: number): Signal => ({ accountId, name: accountId.replace('acc-', '').replace(/^./, (c) => c.toUpperCase()), kind, label, ...(count ? { count } : {}) });
const profile = (accountId: string, openWork: number | null, extra: Partial<CandidateProfile> = {}): CandidateProfile => ({ accountId, name: accountId, active: true, accountType: 'atlassian', openWork, ...extra });
const opts = (profiles: CandidateProfile[] = []) => ({ subjectId: ME, profiles: Object.fromEntries(profiles.map((p) => [p.accountId, p])) });

describe('scoreItem', () => {
  it('suggests nobody when there are no candidates', () => {
    expect(scoreItem([], opts())).toEqual([]);
  });

  it('never suggests the person who is leaving (solo site)', () => {
    expect(scoreItem([s(ME, 'commented'), s(ME, 'sameTeam')], opts())).toEqual([]);
  });

  it('skips inactive people and apps', () => {
    const r = scoreItem([s('acc-gone', 'commented'), s('acc-bot', 'commented'), s('acc-ada', 'sameEpic')], opts([profile('acc-gone', 1, { active: false }), profile('acc-bot', 0, { accountType: 'app' })]));
    expect(r.map((x) => x.accountId)).toEqual(['acc-ada']);
  });

  it('breaks ties by lighter workload, then by name', () => {
    const same = (id: string) => [s(id, 'sameEpic', 'Works on 1 other item')];
    // Both neutral workloads (no score change), so equal scores: fewer open items wins.
    expect(scoreItem([...same('acc-zoe'), ...same('acc-amy')], opts([profile('acc-zoe', 7), profile('acc-amy', 12)])).map((x) => x.accountId)).toEqual(['acc-zoe', 'acc-amy']);
    // Unknown workloads: alphabetical.
    expect(scoreItem([...same('acc-zoe'), ...same('acc-amy')], opts()).map((x) => x.accountId)).toEqual(['acc-amy', 'acc-zoe']);
  });

  it('ranks an overloaded candidate below a lighter one, but still shows them with the reason', () => {
    const signals = [s('acc-busy', 'commented', 'Commented on PHX-1'), s('acc-busy', 'sameEpic', 'Works on 2 other items'), s('acc-light', 'sameEpic', 'Works on 1 other item')];
    const r = scoreItem(signals, opts([profile('acc-busy', 30), profile('acc-light', 3)]));
    expect(r.map((x) => x.accountId)).toEqual(['acc-light', 'acc-busy']);
    expect(r[1].reasons).toContain('Heavy workload: 30 open');
    expect(r[1].confidence).not.toBe('high');
    expect(r[0].reasons).toEqual(['Works on 1 other item', 'Light workload: 3 open']);
  });

  it('rates suggestions without a tie to the item as low, however much they collaborate', () => {
    const r = scoreItem([s('acc-pal', 'collaborator', 'Works with them on 6 items', 6), s('acc-pal', 'sameTeam')], opts([profile('acc-pal', 7)]));
    expect(r[0]).toMatchObject({ accountId: 'acc-pal', confidence: 'low' });
    expect(r[0].score).toBeGreaterThan(3);
  });

  it('keeps strong matches high at a normal workload of 15', () => {
    const r = scoreItem([s('acc-a', 'commented'), s('acc-a', 'waitingOnThis'), s('acc-a', 'epicOwner')], opts([profile('acc-a', 15)]));
    expect(r[0].confidence).toBe('high');
  });

  it('grades confidence from how directly a person is tied to the item', () => {
    const r = scoreItem([s('acc-a', 'commented'), s('acc-a', 'linkedWork'), s('acc-b', 'reported'), s('acc-c', 'sameTeam')], { ...opts(), limit: 5 });
    expect(Object.fromEntries(r.map((x) => [x.accountId, x.confidence]))).toEqual({ 'acc-a': 'high', 'acc-b': 'medium', 'acc-c': 'low' });
  });

  it('caps repeated signals and limits the list', () => {
    expect(kindWeight('commented', 10)).toBe(kindWeight('commented', 3));
    expect(kindWeight('commented', 2)).toBeCloseTo(4.5);
    expect(kindWeight('collaborator', 4)).toBe(2);
    const many = ['a', 'b', 'c', 'd', 'e'].map((x) => s(`acc-${x}`, 'sameTeam'));
    expect(scoreItem(many, opts())).toHaveLength(3);
  });

  it('describes workload in plain words', () => {
    expect(workloadAdjustment(null)).toEqual({ delta: 0, heavy: false, overloaded: false });
    expect(workloadAdjustment(2)).toMatchObject({ delta: 0.5, reason: 'Light workload: 2 open' });
    expect(workloadAdjustment(15)).toMatchObject({ delta: 0, reason: '15 open items', heavy: false });
    expect(workloadAdjustment(22)).toMatchObject({ delta: -0.75, reason: 'Heavy workload: 22 open', heavy: true, overloaded: false });
    expect(workloadAdjustment(40)).toMatchObject({ delta: -4, heavy: true, overloaded: true });
  });
});

describe('requireProfile', () => {
  it('only suggests people who were looked up once candidates are known', () => {
    const signals = [s('acc-known', 'sameTeam'), s('acc-unchecked', 'sameTeam')];
    const profiles = opts([profile('acc-known', 3)]).profiles;
    expect(scoreItem(signals, { subjectId: ME, profiles }).map((x) => x.accountId).sort()).toEqual(['acc-known', 'acc-unchecked']);
    expect(scoreItem(signals, { subjectId: ME, profiles, requireProfile: true }).map((x) => x.accountId)).toEqual(['acc-known']);
  });
});
