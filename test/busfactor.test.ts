import { describe, expect, it } from 'vitest';
import { buildRadar, daysUntil, pageTopic, relatedEpic, shadowAdf, shadowSummary, topicTokens, type RadarInput, type RadarWork, type ShadowTask } from '../src/core/busfactor';
import type { StatusCategory } from '../src/core/handoff';
import { adfToText } from '../src/core/text';
import { seededRadarInput } from './radarFixture';

const NOW = new Date('2026-12-14T15:00:00Z');
const day = (offset: number) => new Date(NOW.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

const ME = { accountId: 'me', name: 'Morgan Lee' };
const T = [
  { accountId: 't0', name: 'Riley Chen' },
  { accountId: 't1', name: 'Sam Patel' },
  { accountId: 't2', name: 'Jo Park' },
];
const seeded = (teammates = T) => seededRadarInput(ME, teammates, NOW);

const summary = (r: ReturnType<typeof buildRadar>) => r.flags.map((f) => `${f.level} ${f.exposure} ${f.key ?? f.title} ${f.holder.name}`);

describe('bus-factor radar on the seeded demo workspace', () => {
  it('flags the teammate-only epic, the epic mostly one person holds, and every single-editor page', () => {
    const r = buildRadar(seeded(), NOW);
    expect(summary(r)).toEqual([
      'high single PHX-25 Jo Park',
      'high single Incident review: duplicate payouts on 18 November Morgan Lee',
      'high single Runbook: payout reconciliation failures Morgan Lee',
      'high single On-call and team rituals Morgan Lee',
      'high mostly PHX-2 Morgan Lee',
      'medium single ADR-001: Retry policy for soft-declined card payments Morgan Lee',
      'medium single ADR-002: Idempotency keys for charges and payouts Morgan Lee',
      'medium single ADR-003: NovaPay as a second payment provider Morgan Lee',
      'low single Onboarding: Phoenix Payments team Morgan Lee',
      'low single Payments API v2: charge and refund endpoints Morgan Lee',
    ]);
    expect(r.checked).toEqual({
      epics: 5,
      items: 23,
      pages: 8,
      pagesUnknown: 0,
    });
    expect(r.people.map((p) => [p.person.name, p.single, p.mostly, p.high])).toEqual([
      ['Morgan Lee', 8, 1, 4],
      ['Jo Park', 1, 0, 1],
    ]);
  });

  it('explains each flag', () => {
    const r = buildRadar(seeded(), NOW);
    const chargebacks = r.flags.find((f) => f.key === 'PHX-25')!;
    expect(chargebacks).toMatchObject({
      held: 3,
      total: 3,
      holderActive: true,
      url: 'https://example.atlassian.net/browse/PHX-25',
    });
    expect(chargebacks.reasons).toEqual(['2 open items', '1 in progress', '1 high priority', `Due in 8 days: PHX-26`, 'Updated today']);
    expect(chargebacks.open.map((o) => o.key)).toEqual(['PHX-26', 'PHX-27']);

    const payouts = r.flags.find((f) => f.key === 'PHX-2')!;
    expect(payouts).toMatchObject({ exposure: 'mostly', held: 4, total: 5 });
    expect(payouts.reasons).toContain('Blocks PHX-13 (Riley Chen)');
    expect(payouts.reasons).toContain('Due in 4 days: PHX-10');

    const runbook = r.flags.find((f) => f.title.startsWith('Runbook'))!;
    expect(runbook.reasons).toEqual(['Runbook', 'Related to PHX-2', 'Updated today']);
    expect(runbook.related).toMatchObject({
      key: 'PHX-2',
      title: 'Payout reconciliation',
    });
  });

  it('suggests shadows already near the work, and not people who already hold things alone', () => {
    const r = buildRadar(seeded(), NOW);
    const payouts = r.flags.find((f) => f.key === 'PHX-2')!;
    expect(payouts.candidates[0]).toMatchObject({
      person: { name: 'Riley Chen' },
      reasons: ['1 item in this epic', '2 other items in PHX'],
    });
    const runbook = r.flags.find((f) => f.title.startsWith('Runbook'))!;
    expect(runbook.candidates[0]).toMatchObject({
      person: { name: 'Riley Chen' },
      reasons: ['Works on Payout reconciliation', '3 items in PHX'],
    });
    // Morgan holds 9 things alone, so isn't suggested to shadow Jo's epic.
    const chargebacks = r.flags.find((f) => f.key === 'PHX-25')!;
    expect(chargebacks.candidates.map((c) => c.person.name)).toEqual(['Riley Chen', 'Sam Patel']);
  });

  it('in solo mode, flags every epic and page as yours with nobody to suggest', () => {
    const r = buildRadar(seeded([]), NOW);
    expect(r.flags).toHaveLength(13);
    expect(new Set(r.flags.map((f) => f.holder.accountId))).toEqual(new Set(['me']));
    expect(r.flags.every((f) => f.exposure === 'single' && f.candidates.length === 0)).toBe(true);
  });
});

describe('shadow tasks', () => {
  const withShadow = (category: StatusCategory): RadarInput => {
    const input = seeded();
    const shadowWork: RadarWork = {
      id: 'x',
      key: 'PHX-40',
      summary: 'Shadow Jo Park: Chargeback evidence packs',
      epic: false,
      parentKey: 'PHX-25',
      status: category === 'done' ? 'Done' : 'To Do',
      category,
      assignee: T[0],
      shadow: true,
      links: [],
    };
    const task: ShadowTask = {
      key: 'PHX-40',
      target: 'epic:PHX-25',
      assignee: T[0],
      status: shadowWork.status,
      category,
    };
    return { ...input, work: [...input.work, shadowWork], shadows: [task] };
  };

  it('an open shadow is shown on the flag but is not yet knowledge', () => {
    const f = buildRadar(withShadow('new'), NOW).flags.find((x) => x.key === 'PHX-25')!;
    expect(f).toMatchObject({
      exposure: 'single',
      held: 3,
      total: 3,
      shadow: {
        key: 'PHX-40',
        done: false,
        url: 'https://example.atlassian.net/browse/PHX-40',
      },
    });
  });

  it('a done shadow makes its assignee a holder', () => {
    const f = buildRadar(withShadow('done'), NOW).flags.find((x) => x.key === 'PHX-25')!;
    expect(f).toMatchObject({
      exposure: 'mostly',
      held: 3,
      total: 4,
      shadow: { done: true },
    });
  });

  it('a done shadow on a page clears it', () => {
    const input = seeded();
    input.shadows = [
      {
        key: 'PHX-41',
        target: 'page:P4',
        assignee: T[0],
        status: 'Done',
        category: 'done',
      },
    ];
    expect(buildRadar(input, NOW).flags.some((f) => f.id === 'page:P4')).toBe(false);
  });

  it('writes a description that says what to learn and how', () => {
    const r = buildRadar(seeded(), NOW);
    const f = r.flags.find((x) => x.key === 'PHX-25')!;
    expect(shadowSummary(f)).toBe('Shadow Jo Park: Chargeback evidence packs');
    const t = adfToText(shadowAdf(f, { shadow: T[0], by: ME, ref: 'abcd1234' }));
    expect(t).toContain('Riley Chen shadows Jo Park on PHX-25 Chargeback evidence packs, so it no longer depends on one person.');
    expect(t).toContain('Only Jo Park has worked on this epic so far (3 work items).');
    expect(t).toContain('PHX-26 Assemble evidence packs for card-network disputes (In Progress, due');
    expect(t).toContain('Pair with Jo on PHX-26.');
    expect(t).toContain('Due in 8 days: PHX-26');
    expect(t).not.toContain('Updated today');
    expect(t).toContain('Baton shadow ref abcd1234');
  });

  it('adjusts the steps when the holder has left', () => {
    const input = seeded();
    input.people.me = { name: 'Morgan Lee', active: false };
    const r = buildRadar(input, NOW);
    const runbook = r.flags.find((f) => f.title.startsWith('Runbook'))!;
    expect(runbook.reasons).toContain('Morgan Lee is no longer active');
    expect(runbook.holderActive).toBe(false);
    const t = adfToText(shadowAdf(runbook, { shadow: T[0], by: T[1], ref: 'abcd1234' }));
    expect(t).toContain('Morgan Lee is no longer active');
    expect(t).not.toContain('Walk through it with Morgan');
  });
});

describe('edge cases', () => {
  it('counts pages whose editors could not be told, and does not flag them', () => {
    const input = seeded();
    input.pages[0].editors = [];
    delete input.pages[1].editors;
    const r = buildRadar(input, NOW);
    expect(r.checked.pagesUnknown).toBe(2);
    expect(r.flags.some((f) => f.id === 'page:P1' || f.id === 'page:P2')).toBe(false);
  });

  it('a page with a second editor or a different owner is shared', () => {
    const input = seeded();
    input.pages[3].editors = ['me', 't0'];
    input.pages[6].ownerId = 't1';
    const ids = buildRadar(input, NOW).flags.map((f) => f.id);
    expect(ids).not.toContain('page:P4');
    expect(ids).not.toContain('page:P7');
  });

  it('ignores apps and epics with no open or no assigned work', () => {
    const input = seeded();
    input.people.t2 = { name: 'Jo Park', app: true };
    expect(buildRadar(input, NOW).flags.some((f) => f.key === 'PHX-25')).toBe(false);
  });

  it('marks overdue work', () => {
    const input = seeded();
    input.work.find((w) => w.key === 'PHX-26')!.due = day(-2);
    expect(buildRadar(input, NOW).flags.find((f) => f.key === 'PHX-25')!.reasons).toContain('Overdue: PHX-26');
  });
});

describe('helpers', () => {
  it('reads page topics from titles', () => {
    expect(pageTopic('Runbook: payout reconciliation failures')?.label).toBe('Runbook');
    expect(pageTopic('On-call and team rituals')?.label).toBe('On-call guide');
    expect(pageTopic('Postmortem for the March outage')?.label).toBe('Incident review');
    expect(pageTopic('ADR-002: Idempotency keys')?.label).toBe('Records decisions');
    expect(pageTopic('Team lunch')).toBeUndefined();
  });

  it('matches pages to the epic they are about', () => {
    expect([...topicTokens('Retries for declined card payments')]).toEqual(['retry', 'declined', 'card', 'payment']);
    const epics = [
      {
        key: 'A',
        text: 'Payout reconciliation Nightly payout reconciliation job',
      },
      { key: 'B', text: 'Card payment retries' },
      { key: 'C', text: 'Card payment provider' },
    ];
    expect(relatedEpic('Runbook: payout reconciliation failures', epics)?.key).toBe('A');
    // "card" and "payment" are in most epics, so they don't decide.
    expect(relatedEpic('Card payment limits', epics)).toBeUndefined();
  });

  it('counts days to a due date', () => {
    expect(daysUntil(day(3), NOW)).toBe(3);
    expect(daysUntil(day(-1), NOW)).toBe(-1);
    expect(daysUntil('soon', NOW)).toBeUndefined();
  });
});
