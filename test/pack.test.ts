import { describe, expect, it } from 'vitest';
import { accountIdOf, AI_STALE_MS, analysisStuck, looksDone, type SourceStat } from '../src/core/handoff';
import { buildPack, candidatePool, classifyItems } from '../src/core/pack';
import { daysUntil } from '../src/core/risks';
import { ADA, ALANA, CASSI, demoContext, ME, NOW } from './handoffContext';

const keys = (items: Array<{ key?: string; title: string }>) => items.map((i) => i.key ?? i.title);

describe('classifyItems', () => {
  const s = classifyItems(demoContext(), NOW);

  it('puts open work in Open work, merging the graph with Jira and labelling Jira-only items', () => {
    expect(keys(s.openWork)).toEqual(['PHX-7', 'PHX-10', 'PHX-5', 'PHX-20', 'PHX-1']);
    const phx10 = s.openWork.find((i) => i.key === 'PHX-10')!;
    expect(phx10).toMatchObject({ origin: 'jira', originNote: expect.stringContaining('Teamwork Graph'), typeLabel: 'Story' });
    expect(s.openWork.find((i) => i.key === 'PHX-5')).toMatchObject({ origin: 'both', priority: 'High', dueAt: '2026-12-20', status: 'In Progress' });
  });

  it('leaves out done work and work Jira says is someone else\'s now', () => {
    expect(keys(s.openWork)).not.toContain('PHX-12');
    expect(keys(s.openWork)).not.toContain('PHX-13');
  });

  it('keeps open pull requests, created pages, owned goals, meetings they run and teams', () => {
    expect(keys(s.inFlightCode)).toEqual(['#42']);
    expect(keys(s.knowledge)).toEqual(['ADR-001: Retry policy', 'Runbook: payout reconciliation failures']);
    expect(s.commitments.map((i) => [i.title, i.needsSuccessor])).toEqual([
      ['Recover 20% of soft declines', true],
      ['Payments weekly', true],
      ['Payments', false],
    ]);
  });

  it('falls back to graph status when Jira could not be read', () => {
    const c = demoContext({ jira: {}, jiraOpenWorkKnown: false });
    expect(keys(classifyItems(c, NOW).openWork).sort()).toEqual(['PHX-1', 'PHX-13', 'PHX-20', 'PHX-5', 'PHX-7']);
  });
});

describe('buildPack', () => {
  const pack = buildPack(demoContext(), { now: NOW });
  const all = Object.values(pack.sections).flat();

  it('suggests at least one successor, with reasons, for every item that needs one', () => {
    for (const item of all.filter((i) => i.needsSuccessor)) {
      expect(item.successors.length, item.title).toBeGreaterThan(0);
      expect(item.successors[0].reasons.length, item.title).toBeGreaterThan(0);
    }
    expect(pack.solo).toBe(false);
  });

  it('picks the person the work is tied to', () => {
    const top = (key: string) => all.find((i) => i.key === key)!.successors[0];
    // Ada is waiting on PHX-10 and works in its epic; Cassi commented but is overloaded.
    expect(top('PHX-10')).toMatchObject({ accountId: ADA.accountId, confidence: 'high' });
    expect(top('PHX-10').reasons).toEqual(expect.arrayContaining(['Waiting on this (PHX-13)', 'Light workload: 4 open']));
    // Alana works in the PCI epic.
    expect(top('PHX-20')).toMatchObject({ accountId: ALANA.accountId });
    // The page Alana co-edited goes to her; the meeting goes to its attendee.
    expect(all.find((i) => i.title === 'ADR-001: Retry policy')!.successors[0].accountId).toBe(ALANA.accountId);
    expect(all.find((i) => i.title === 'Payments weekly')!.successors[0]).toMatchObject({ accountId: ALANA.accountId, reasons: expect.arrayContaining(['Attends it']) });
    // The subject is never suggested.
    expect(all.flatMap((i) => i.successors).some((x) => x.accountId === ME.accountId)).toBe(false);
  });

  it('flags the risks of this handoff', () => {
    const byKind = (k: string) => pack.risks.filter((r) => r.kind === k).map((r) => r.title);
    expect(byKind('blocking-others')).toEqual(['Ada Stone is waiting on PHX-10']);
    expect(byKind('blocked')).toEqual(['PHX-5 is blocked by PHX-7']);
    expect(byKind('due-soon')).toEqual(['PHX-7 is due in 2 days', 'PHX-10 is due in 4 days', 'PHX-5 is due in 6 days']);
    expect(byKind('no-reviewer')).toEqual(['#42 has no other reviewer']);
    expect(byKind('single-owner')).toEqual(['Only Sam has worked on "Runbook: payout reconciliation failures"']);
    expect(byKind('meeting-lead')).toEqual(['Sam runs "Payments weekly"']);
    expect(pack.risks[0].severity).toBe('high');
    expect(pack.risks.at(-1)!.severity).toBe('medium');
  });

  it('flags work due shortly after the last day', () => {
    const p = buildPack(demoContext(), { now: NOW, lastDay: '2027-01-15' });
    expect(p.risks.filter((r) => r.kind === 'due-after-leaving').map((r) => [r.title, r.severity])).toEqual([['PHX-20 is due after Sam leaves', 'high']]);
  });

  it('works on a solo site: no suggestions, a hint instead', () => {
    const solo = buildPack(
      demoContext({
        epicPeers: {},
        teams: [{ id: 't', name: 'Payments', members: [ME] }],
        pageContributors: {},
        candidates: {},
        jira: Object.fromEntries(Object.entries(demoContext().jira).map(([k, w]) => [k, { ...w, links: [], commenters: [] }])),
        items: demoContext().items.map((i) => ({ ...i, attendees: undefined, author: i.author && { ...i.author, id: `ari:cloud:identity::user/${ME.accountId}` } })),
      }),
      { now: NOW },
    );
    expect(solo.solo).toBe(true);
    expect(solo.soloHint).toContain('choose a teammate');
    expect(Object.values(solo.sections).flat().every((i) => i.successors.length === 0)).toBe(true);
    expect(solo.sections.openWork.length).toBeGreaterThan(0);
  });
});

describe('candidatePool', () => {
  it('ranks the most connected people first and leaves out the subject', () => {
    // Cassi: commented on PHX-10, and has open work in the PHX-1 epic (3 items tie her). Alana: PCI epic,
    // ADR page, weekly meeting. Ada: waiting on PHX-10, same epic.
    expect(candidatePool(demoContext(), NOW).map((p) => p.accountId)).toEqual([CASSI.accountId, ALANA.accountId, ADA.accountId]);
    expect(candidatePool(demoContext(), NOW, 1)).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('reads account ids from user ARIs', () => {
    expect(accountIdOf('ari:cloud:identity::user/abc')).toBe('abc');
    expect(accountIdOf('abc')).toBe('abc');
    expect(accountIdOf('ari:cloud:jira:x:issue/1')).toBeUndefined();
  });

  it('counts calendar days and recognises done statuses', () => {
    expect(daysUntil('2026-12-14', NOW)).toBe(0);
    expect(daysUntil('2026-12-20T09:00:00Z', NOW)).toBe(6);
    expect(daysUntil('2026-12-10', NOW)).toBe(-4);
    expect(looksDone('Done')).toBe(true);
    expect(looksDone('In Progress')).toBe(false);
    expect(looksDone('To Do', '2026-01-01')).toBe(true);
  });
});

describe('handoff records', () => {
  it('runs gather steps in order and skips finished ones', async () => {
    const { newSteps, nextGatherStep } = await import('../src/core/handoff');
    const steps = newSteps();
    expect(nextGatherStep(steps)).toBe('graph');
    steps[0].status = 'failed';
    steps[1].status = 'done';
    expect(nextGatherStep(steps)).toBe('knowledge');
    for (const s of steps) s.status = 'done';
    expect(nextGatherStep(steps)).toBeNull();
  });

  it('summarises a pack and validates input', async () => {
    const { packSummary, isIsoDate, isReason, splitChunks } = await import('../src/core/handoff');
    const s = packSummary(buildPack(demoContext(), { now: NOW }));
    expect(s).toMatchObject({ openWork: 5, inFlightCode: 1, knowledge: 2, commitments: 3, fromJiraOnly: 1, solo: false });
    expect(s.withSuccessor).toBe(s.needSuccessor);
    expect(isIsoDate('2026-12-24')).toBe(true);
    expect(isIsoDate('2026-13-45')).toBe(false);
    expect(isIsoDate('24/12/2026')).toBe(false);
    expect(isReason('leave')).toBe(true);
    expect(isReason('fired')).toBe(false);
    expect(splitChunks('abcdefg', 3)).toEqual(['abc', 'def', 'g']);
    expect(splitChunks('', 3)).toEqual(['']);
  });
});

describe('packDigest', () => {
  it('writes one readable line per item and risk', async () => {
    const { packDigest } = await import('../src/core/pack');
    const d = packDigest(buildPack(demoContext(), { now: NOW }));
    expect(d.sections.openWork[0]).toMatch(/^PHX-7 Retries fire twice.*\[Bug, In Progress, due 2026-12-16\] → /);
    expect(d.sections.openWork.find((l) => l.startsWith('PHX-10'))).toContain('jira-only');
    expect(d.sections.commitments.find((l) => l.startsWith('Payments ['))).not.toContain('→');
    expect(d.risks[0]).toMatch(/^high /);
  });

  it('suggests only looked-up people once candidates are known', () => {
    const ctx = demoContext();
    const { 'acc-cassi': _cassi, ...rest } = ctx.candidates;
    const pack = buildPack({ ...ctx, candidates: rest }, { now: NOW });
    expect(Object.values(pack.sections).flat().flatMap((i) => i.successors).some((x) => x.accountId === CASSI.accountId)).toBe(false);
  });
});

describe('sectionGaps', () => {
  it('reports no gaps when every source loaded', () => {
    expect(buildPack(demoContext(), { now: NOW }).gaps).toEqual({});
  });

  it('marks a section incomplete when its source failed, instead of claiming it is empty', async () => {
    const { sectionGaps } = await import('../src/core/pack');
    const base = demoContext();
    const failed = { ...base, sources: base.sources.map((s) => (s.id === 'userCreatedContent' ? { ...s, ok: false, error: 'In evaluation not implemented yet' } : s)) };
    expect(sectionGaps(failed)).toEqual({ knowledge: ['Created pages and posts'] });
    // A whole gather step that never ran leaves its sources missing.
    expect(sectionGaps({ ...base, sources: base.sources.filter((s) => s.id !== 'pageContributors') })).toEqual({ knowledge: ['Page editors'] });
  });

  it('only flags open work when Jira could not be read', async () => {
    const { sectionGaps } = await import('../src/core/pack');
    const base = demoContext();
    const graphFailed = { ...base, sources: base.sources.map((s) => (s.id === 'userAssignedWorkItems' ? { ...s, ok: false } : s)) };
    expect(sectionGaps(graphFailed)).toEqual({});
    const jiraFailed = { ...base, jiraOpenWorkKnown: false, sources: base.sources.map((s) => (s.id === 'jiraOpenWork' ? { ...s, ok: false } : s)) };
    expect(sectionGaps(jiraFailed)).toEqual({ openWork: ['Open work from Jira (statuses come from Teamwork Graph)'] });
  });
});

describe('upgradePack', () => {
  it('fills fields older packs lack, so the UI never reads undefined', async () => {
    const { upgradePack } = await import('../src/core/handoff');
    const { gaps: _gaps, ...old } = buildPack(demoContext(), { now: NOW });
    expect(upgradePack(old as never).gaps).toEqual({});
    const current = buildPack(demoContext(), { now: NOW });
    expect(upgradePack(current)).toEqual(current);
  });
});

describe('a pack that is not everything', () => {
  const withSource = (id: string, over: Partial<SourceStat>) => demoContext().sources.map((s) => (s.id === id ? { ...s, ...over } : s));

  it('says how much open work was left out, and how much there is', () => {
    const pack = buildPack(demoContext({ sources: withSource('jiraOpenWork', { more: true }), jiraOpenWorkTotal: 212 }), { now: NOW });
    expect(pack.limits).toEqual({ openWork: "Sam has about 212 open work items. Baton read 5 of them, the earliest due dates first; the rest aren't included." });
    expect(pack.gaps.openWork).toBeUndefined();
  });

  it('still says so when Jira could not give a total', () => {
    const pack = buildPack(demoContext({ sources: withSource('jiraOpenWork', { more: true }) }), { now: NOW });
    expect(pack.limits!.openWork).toContain('more than 5 open work items');
  });

  it('names the section a capped graph query feeds, unless the query failed', () => {
    expect(buildPack(demoContext({ sources: withSource('userCreatedContent', { more: true }) }), { now: NOW }).limits!.knowledge).toContain('Created pages and posts');
    const failed = buildPack(demoContext({ sources: withSource('userCreatedContent', { more: true, ok: false, busy: true }) }), { now: NOW });
    expect(failed.limits).toBeUndefined();
    expect(failed.gaps.knowledge).toEqual(['Created pages and posts']);
    expect(failed.busy).toBe(true);
  });

  it('adds nothing when everything was read', () => {
    const pack = buildPack(demoContext(), { now: NOW });
    expect(pack).not.toHaveProperty('limits');
    expect(pack).not.toHaveProperty('busy');
  });

  it('builds an empty pack for someone with nothing, without failing', () => {
    const pack = buildPack(demoContext({ items: [], jira: {}, epicPeers: {}, epicOwners: {}, pageContributors: {}, teams: [], candidates: {} }), { now: NOW });
    expect(Object.values(pack.sections).flat()).toEqual([]);
    expect(pack.risks).toEqual([]);
    expect(pack.solo).toBe(true);
  });
});

it('never suggests an app, even when it reported or commented on the work', () => {
  const base = demoContext();
  const bot = { accountId: 'acc-bot', name: 'Deploy Bot', app: true as const };
  const pack = buildPack({ ...base, jira: { ...base.jira, 'PHX-20': { ...base.jira['PHX-20'], reporter: bot, commenters: [{ ...bot, count: 9 }] } } }, { now: NOW });
  expect(JSON.stringify(pack)).not.toContain('acc-bot');
});

it('shows analysis that never finished as failed, but not while it can still be running', () => {
  const rec = { status: 'analysing' as const, updatedAt: NOW.toISOString() };
  expect(analysisStuck(rec, new Date(NOW.getTime() + AI_STALE_MS - 1000))).toBe(false);
  expect(analysisStuck(rec, new Date(NOW.getTime() + AI_STALE_MS + 1000))).toBe(true);
  expect(analysisStuck({ ...rec, status: 'ready' }, new Date(NOW.getTime() + 10 * AI_STALE_MS))).toBe(false);
});
