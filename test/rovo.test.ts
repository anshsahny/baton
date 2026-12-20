import { describe, expect, it } from 'vitest';
import { buildRadar } from '../src/core/busfactor';
import type { Decision, Pack, PackAi } from '../src/core/handoff';
import { buildPack } from '../src/core/pack';
import { effectiveReview } from '../src/core/review';
import {
  age,
  decisionsAnswer,
  handoffPackAnswer,
  linkPack,
  matchProject,
  md,
  parsePersonQuery,
  personContextAnswer,
  pickUser,
  radarAnswer,
  successorsAnswer,
  workItemKey,
  type ActionResult,
  type PackSource,
} from '../src/core/rovo';
import { ADA, ALANA, CASSI, demoContext, ME, NOW } from './handoffContext';
import { seededRadarInput } from './radarFixture';

const BATON = { label: 'Start a handoff for Sam Rivera in Baton', url: 'https://example.atlassian.net/jira/apps/app/env/handoffs/new' };
const LIVE: PackSource = { kind: 'live', builtAt: NOW.toISOString(), cached: false, skipped: [] };
const SAVED: Extract<PackSource, { kind: 'handoff' }> = { kind: 'handoff', handoffId: 'h1', status: 'ready to review', builtAt: NOW.toISOString(), reason: 'Going on leave', lastDay: '2026-12-19' };
const pack = (): Pack => buildPack(demoContext(), { now: NOW });
const decision = (id: string, quote: string): Decision => ({ id, decision: `Decision ${id}`, quote, sourceId: `comment:${id}`, sourceKind: 'comment', sourceTitle: 'Retry soft-declined card payments', key: 'PHX-5', url: 'https://example.atlassian.net/browse/PHX-5?focusedCommentId=1' });
const ai = (over: Partial<PackAi> = {}): PackAi => ({ status: 'ready', startedAt: NOW.toISOString(), decisionsStatus: 'ok', decisions: [decision('d1', 'We retry soft declines three times.'), decision('d2', 'Hard declines are never retried.')], documents: 12, rejected: 1, summaryStatus: 'ok', calls: [], inputTokens: 0, outputTokens: 0, ...over });

/** Every link is https, and the whole answer stays far below Rovo's output limit. */
function wellFormed(r: ActionResult) {
  for (const m of r.markdown.matchAll(/\]\(([^)]*)\)/g)) expect(m[1]).toMatch(/^https:\/\//);
  expect(JSON.stringify(r).length).toBeLessThan(60_000);
}

describe('people', () => {
  it('reads who the user means', () => {
    expect(parsePersonQuery(undefined)).toEqual({ kind: 'self' });
    expect(parsePersonQuery('  Me ')).toEqual({ kind: 'self' });
    expect(parsePersonQuery('@Alana Grant')).toEqual({ kind: 'search', text: 'Alana Grant' });
    expect(parsePersonQuery('alana@example.com')).toEqual({ kind: 'search', text: 'alana@example.com' });
    expect(parsePersonQuery('557058:0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b')).toEqual({ kind: 'accountId', id: '557058:0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b' });
    expect(parsePersonQuery('ari:cloud:identity::user/5b10ac8d82e05b22cc7d4ef5')).toEqual({ kind: 'accountId', id: '5b10ac8d82e05b22cc7d4ef5' });
  });

  it('picks one person, or asks', () => {
    const ada = { accountId: 'a', displayName: 'Ada Stone' };
    const adaB = { accountId: 'b', displayName: 'Ada Stonebridge', emailAddress: 'ada.b@example.com' };
    expect(pickUser([], 'x')).toEqual({ kind: 'none' });
    expect(pickUser([adaB], 'ada')).toEqual({ kind: 'one', user: adaB });
    expect(pickUser([ada, adaB], 'ada stone')).toEqual({ kind: 'one', user: ada });
    expect(pickUser([ada, adaB], 'ADA.B@example.com')).toEqual({ kind: 'one', user: adaB });
    expect(pickUser([ada, adaB], 'Ada')).toEqual({ kind: 'many', users: [ada, adaB] });
  });
});

describe('helpers', () => {
  it('formats safely', () => {
    expect(md('Fix [the] *bug* in `x` <now>')).toBe('Fix \\[the\\] \\*bug\\* in \\`x\\` \\<now\\>');
    expect(workItemKey(' phx3-25 ')).toBe('PHX3-25');
    expect(workItemKey('the payouts epic')).toBeUndefined();
    expect(age(NOW.toISOString(), NOW)).toBe('just now');
    expect(age('2026-12-14T14:30:00Z', NOW)).toBe('30 minutes ago');
    expect(age('2026-12-14T12:00:00Z', NOW)).toBe('3 hours ago');
    expect(age('2026-12-11T15:00:00Z', NOW)).toBe('3 days ago');
  });

  it('matches projects by key, then name', () => {
    const ps = [
      { key: 'PHX3', name: 'Phoenix Payments' },
      { key: 'MOBL', name: 'Mobile app' },
      { key: 'MOBW', name: 'Mobile web' },
    ];
    expect(matchProject(ps, 'phx3')).toEqual(ps[0]);
    expect(matchProject(ps, 'phoenix payments')).toEqual(ps[0]);
    expect(matchProject(ps, 'mobile')).toEqual([ps[1], ps[2]]);
    expect(matchProject(ps, 'billing')).toBeUndefined();
  });

  it('links work items that came without a url', () => {
    const p = pack();
    const [first, ...rest] = p.sections.openWork;
    const bare = { ...p, sections: { ...p.sections, openWork: [{ ...first, url: undefined }, { ...first, id: 'page', key: undefined, url: undefined }, ...rest] } };
    expect(linkPack(bare, undefined)).toBe(bare);
    const linked = linkPack(bare, 'https://example.atlassian.net').sections.openWork;
    expect(linked[0].url).toBe(`https://example.atlassian.net/browse/${first.key}`);
    expect(linked[1].url).toBeUndefined();
    expect(linked.slice(2)).toEqual(rest);
  });
});

describe('get-person-context', () => {
  it('summarises open work, pages and teams with links, from a live read', () => {
    const p = pack();
    const r = personContextAnswer(p, LIVE, { baton: BATON }, NOW);
    expect(r.status).toBe('ok');
    expect(r.markdown).toMatch(/^\*\*Sam Rivera\*\* has \d+ open work items/);
    expect(r.markdown).toContain('_Read just now as you: only what you can see._');
    expect(r.markdown).toContain('[PHX-5 Retry soft-declined card payments with backoff](https://example.atlassian.net/browse/PHX-5)');
    expect(r.markdown).toContain(`[${BATON.label}](${BATON.url})`);
    expect(r.data?.counts).toMatchObject({ openWork: p.sections.openWork.length, risks: p.risks.length });
    wellFormed(r);
  });

  it('says what only they know, from the latest radar scan', () => {
    const radar = buildRadar(seededRadarInput(ME, [ADA, ALANA, CASSI], NOW), NOW);
    const mine = radar.flags.filter((f) => f.holder.accountId === ME.accountId);
    const r = personContextAnswer(pack(), LIVE, { baton: BATON, heldAlone: { radar, flags: mine } }, NOW);
    expect(r.markdown).toContain('Only they know (bus-factor radar for Phoenix Payments (PHX), scanned just now):');
    expect(r.markdown).toContain('- **High** · [Incident review: duplicate payouts on 18 November](https://example.atlassian.net/wiki/spaces/PHX/pages/P7): Only Sam Rivera has edited it');
    expect(r.markdown).toContain('- …and 3 more items');
    expect((r.data?.heldAlone as unknown[]).length).toBe(mine.length);
  });

  it('is partial when steps were skipped for time', () => {
    const r = personContextAnswer(pack(), { ...LIVE, skipped: ['Possible successors and their workload'] }, { baton: BATON }, NOW);
    expect(r.status).toBe('partial');
    expect(r.markdown).toContain('Not checked in time: Possible successors and their workload.');
  });
});

describe('get-handoff-pack', () => {
  it('lists risks and items that need an owner, with suggestions', () => {
    const p = pack();
    const r = handoffPackAnswer(p, LIVE, { baton: BATON }, NOW);
    const needing = Object.values(p.sections)
      .flat()
      .filter((i) => i.needsSuccessor);
    expect(r.markdown).toContain(`**Handoff pack for Sam Rivera**: ${needing.length} items need a new owner`);
    expect(r.markdown).toContain('Top risks:');
    expect(r.markdown).toContain('Decisions are extracted only when you build the handoff in Baton.');
    expect(r.markdown).toMatch(/: reassigning work, comments and the handover page happen there, after you review them\./);
    wellFormed(r);
  });

  it("uses the reviewer's choices from a saved handoff", () => {
    const p = pack();
    const [first, second] = p.sections.openWork.filter((i) => i.needsSuccessor);
    const review = effectiveReview(p, { version: 1, items: { [first.id]: { successor: CASSI }, [second.id]: { include: false } }, decisions: {} });
    const r = handoffPackAnswer(p, SAVED, { baton: BATON }, NOW, review);
    expect(r.markdown).toContain('_From your handoff for Sam Rivera in Baton (ready to review, built Dec 14)._');
    expect(r.markdown).toContain('Going on leave · last day Dec 19');
    expect(r.markdown).toMatch(new RegExp(`${first.key} [^\\n]*→ Cassi Moreau \\(your choice\\)`));
    expect(r.markdown).not.toContain(`[${second.key} `);
  });

  it('holds a whole handoff in one answer: what only they know and the first decisions', () => {
    const radar = buildRadar(seededRadarInput(ME, [ADA, ALANA, CASSI], NOW), NOW);
    const mine = radar.flags.filter((f) => f.holder.accountId === ME.accountId);
    const four = ['d1', 'd2', 'd3', 'd4'].map((id) => decision(id, `Quote ${id}.`));
    const p = { ...pack(), ai: ai({ decisions: four }) };
    const review = effectiveReview(p, { version: 1, items: {}, decisions: { d2: false } });
    const r = handoffPackAnswer(p, SAVED, { baton: BATON, heldAlone: { radar, flags: mine } }, NOW, review);
    expect(r.markdown).toContain('Only they know (bus-factor radar for Phoenix Payments (PHX), scanned just now):');
    expect(r.markdown).toContain('Decisions they recorded, each quoted word for word:\n- **Decision d1**: “Quote d1.” ([comment on PHX-5](https://example.atlassian.net/browse/PHX-5?focusedCommentId=1))');
    expect(r.markdown).not.toContain('Quote d2.');
    expect(r.markdown).not.toContain('more decision');
    expect(r.data?.counts).toMatchObject({ decisions: 3 });
    expect((r.data?.decisions as unknown[]).length).toBe(3);
    const pending = handoffPackAnswer({ ...p, ai: ai({ status: 'pending' }) }, SAVED, { baton: BATON }, NOW);
    expect(pending.markdown).toContain('Baton is still reading their comments and pages for decisions.');
    const many = handoffPackAnswer({ ...p, ai: ai({ decisions: [...four, decision('d5', 'Quote d5.')] }) }, SAVED, { baton: BATON }, NOW);
    expect(many.markdown).toContain('- …and 2 more decisions: ask for the decisions to see them all.');
    wellFormed(r);
  });
});

describe('suggest-successors', () => {
  it('gives each suggestion with its reasons', () => {
    const p = pack();
    const r = successorsAnswer(p, LIVE, { baton: BATON }, NOW);
    const item = p.sections.openWork.find((i) => i.successors.length)!;
    expect(r.markdown).toContain(`→ **${item.successors[0].name}** (${item.successors[0].confidence}): ${md(item.successors[0].reasons[0])}`);
    wellFormed(r);
  });

  it('answers for one work item, or says it is not theirs', () => {
    const p = pack();
    const r = successorsAnswer(p, LIVE, { baton: BATON }, NOW, { workItem: 'PHX-5' });
    expect(r.markdown).toContain('**Who could take over PHX-5** from Sam Rivera:');
    expect((r.data?.items as unknown[]).length).toBe(1);
    const missing = successorsAnswer(p, LIVE, { baton: BATON }, NOW, { workItem: 'PHX-999' });
    expect(missing.status).toBe('not_found');
  });
});

describe('get-decisions', () => {
  it('quotes verified decisions with their source, leaving out ones the reviewer dropped', () => {
    const p = { ...pack(), ai: ai() };
    const review = effectiveReview(p, { version: 1, items: {}, decisions: { d2: false } });
    const r = decisionsAnswer(p, SAVED, { baton: BATON }, NOW, review);
    expect(r.status).toBe('ok');
    expect(r.markdown).toContain('- **Decision d1**: “We retry soft declines three times.” ([comment on PHX-5](https://example.atlassian.net/browse/PHX-5?focusedCommentId=1))');
    // Comments from older packs have no url: linked from the site address.
    const { url: _, ...noUrl } = decision('42', 'We keep idempotency keys for 24 hours.');
    const older = decisionsAnswer({ ...p, ai: ai({ decisions: [noUrl] }) }, SAVED, { baton: BATON, siteUrl: 'https://example.atlassian.net' }, NOW);
    expect(older.markdown).toContain('([comment on PHX-5](https://example.atlassian.net/browse/PHX-5?focusedCommentId=42))');
    expect(r.markdown).not.toContain('Hard declines');
    wellFormed(r);
  });

  it('says when analysis is still running, or found nothing', () => {
    expect(decisionsAnswer({ ...pack(), ai: ai({ status: 'pending' }) }, SAVED, { baton: BATON }, NOW).status).toBe('partial');
    const none = decisionsAnswer({ ...pack(), ai: ai({ decisions: [] }) }, SAVED, { baton: BATON }, NOW);
    expect(none.status).toBe('none');
    expect(none.markdown).toContain('Baton read 12 comments and pages and found none it could quote word for word.');
  });
});

describe('find-single-points-of-failure', () => {
  const radar = () => buildRadar(seededRadarInput(ME, [ADA, ALANA, CASSI], NOW), NOW);
  const LINK = { label: 'Open the bus-factor radar in Baton', url: 'https://example.atlassian.net/jira/apps/app/env/radar' };

  it('ranks the flags with holders, reasons and shadows', () => {
    const r = radarAnswer(radar(), { kind: 'radar', scannedAt: '2026-12-14T13:00:00Z', fresh: false }, { baton: LINK }, NOW);
    expect(r.markdown).toMatch(/^\*\*10 single points of failure in Phoenix Payments \(PHX\)\*\*, scanned 2 hours ago: 9 held by one person alone, 1 mostly by one person\./);
    expect(r.markdown).toContain('Who holds the most alone: Sam Rivera (8 only, 1 mostly) · Cassi Moreau (1 only).');
    expect(r.markdown).toContain('- **High** · Epic [PHX-25 Chargeback evidence packs](https://example.atlassian.net/browse/PHX-25): Only Cassi Moreau has worked on it · 3 work items.');
    expect(r.markdown).toContain('Scan again there for up-to-date results.');
    expect((r.data?.flags as unknown[]).length).toBe(10);
    wellFormed(r);
  });

  it("doesn't repeat a key the project name already shows", () => {
    const r = radarAnswer({ ...radar(), project: { id: '1', key: 'PHX3', name: 'Phoenix Payments (PHX3)' } }, { kind: 'radar', scannedAt: NOW.toISOString(), fresh: true }, { baton: LINK }, NOW);
    expect(r.markdown).toMatch(/^\*\*10 single points of failure in Phoenix Payments \(PHX3\)\*\*, scanned just now/);
    expect(r.markdown).toContain('[open the bus-factor radar in Baton](');
  });

  it('says when nothing depends on one person', () => {
    const r = radarAnswer({ ...radar(), flags: [], people: [] }, { kind: 'radar', scannedAt: NOW.toISOString(), fresh: true }, { baton: LINK }, NOW);
    expect(r.markdown).toMatch(/^\*\*Nothing in Phoenix Payments \(PHX\) depends on one person\*\*, scanned just now\./);
  });
});

it('tells the agent when an answer is not everything, and why', () => {
  const base = pack();
  const answer = (over: Partial<Pack>) => personContextAnswer({ ...base, ...over }, LIVE, { baton: BATON }, NOW).markdown;
  expect(answer({})).not.toMatch(/incomplete|aren't included/);
  const same = 'Teamwork Graph has more than Baton reads at once.';
  expect(String(answer({ limits: { inFlightCode: same, commitments: same } })).split(same)).toHaveLength(2);
  expect(answer({ limits: { openWork: "Sam has about 212 open work items. Baton read 100 of them; the rest aren't included." } })).toContain('about 212 open work items');
  expect(answer({ gaps: { commitments: ['Teams'] } })).toContain('May be incomplete: Commitments (Teams)');
  expect(answer({ gaps: { commitments: ['Teams'] }, busy: true })).toContain('because Atlassian was busy (ask again in a minute)');
});
