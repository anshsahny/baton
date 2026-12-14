// The demo workspace (src/seed/fixtures/phoenix.json) as the seeder leaves it, as radar input: keys in
// fixture order, statuses and due dates as seeded, every page edited only by "me".
// Shared by test/busfactor.test.ts and the UI harness.

import type { PersonInfo, RadarInput, RadarPage, RadarWork } from '../src/core/busfactor';
import type { Person, StatusCategory } from '../src/core/handoff';
import phoenix from '../src/seed/fixtures/phoenix.json';

const CATEGORY: Record<string, StatusCategory> = {
  'To Do': 'new',
  'In Progress': 'indeterminate',
  Done: 'done',
};

export function seededRadarInput(me: Person, teammates: readonly Person[], now: Date, siteUrl = 'https://example.atlassian.net'): RadarInput {
  const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  // The seeder creates items in fixture order (creationPlan), so keys follow it: S1 is PHX-5, E5 is PHX-25.
  const ordered = phoenix.issues;
  const keyOf = new Map(ordered.map((i, n) => [i.id, `PHX-${n + 1}`]));
  const who = (ref: string) => (ref === 'me' ? me : (teammates[Number(ref.split(':')[1])] ?? me));
  const byId = new Map(phoenix.issues.map((i) => [i.id, i]));
  const work: RadarWork[] = ordered.map((i) => ({
    id: i.id,
    key: keyOf.get(i.id)!,
    summary: i.summary,
    epic: i.type === 'Epic',
    ...('parent' in i && i.parent ? { parentKey: keyOf.get(i.parent) } : {}),
    status: i.status,
    category: CATEGORY[i.status],
    assignee: who(i.assignee),
    ...('priority' in i && i.priority ? { priority: i.priority } : {}),
    ...('dueInDays' in i && typeof i.dueInDays === 'number' ? { due: day(i.dueInDays) } : {}),
    updated: now.toISOString(),
    links: [
      ...phoenix.links
        .filter((l) => l.from === i.id)
        .map((l) => ({
          key: keyOf.get(l.to)!,
          direction: 'blocks' as const,
          category: CATEGORY[byId.get(l.to)!.status],
        })),
      ...phoenix.links
        .filter((l) => l.to === i.id)
        .map((l) => ({
          key: keyOf.get(l.from)!,
          direction: 'blockedBy' as const,
          category: CATEGORY[byId.get(l.from)!.status],
        })),
    ],
  }));
  const pages: RadarPage[] = phoenix.pages.map((p) => ({
    id: p.id,
    title: p.title,
    url: `${siteUrl}/wiki/spaces/PHX/pages/${p.id}`,
    version: 1,
    updated: now.toISOString(),
    ownerId: me.accountId,
    editors: [me.accountId],
    source: 'graph',
  }));
  const people: Record<string, PersonInfo> = Object.fromEntries([me, ...teammates].map((p) => [p.accountId, { name: p.name, active: true }]));
  return {
    project: { id: '10000', key: 'PHX', name: 'Phoenix Payments' },
    space: { id: '20000', key: 'PHX', name: 'Phoenix Payments' },
    siteUrl,
    work,
    pages,
    shadows: [],
    people,
    gaps: [],
  };
}
