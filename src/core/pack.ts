// Builds a handoff pack from gathered context: sections, successor suggestions and risks.
// Pure and fast (no network); runs in the queue consumer. No Forge imports.

import {
  accountIdOf,
  firstName,
  looksDone,
  SECTIONS,
  type GatheredContext,
  type JiraWork,
  type Pack,
  type PackItem,
  type Person,
  type SectionId,
} from './handoff';
import { findRisks } from './risks';
import { scoreItem, type Signal } from './successors';
import type { ContextItem, ContextItemType, PersonRef } from './types';

const TYPE_LABEL: Partial<Record<ContextItemType, string>> = {
  workItem: 'Work item',
  page: 'Page',
  blogPost: 'Blog post',
  whiteboard: 'Whiteboard',
  pullRequest: 'Pull request',
  goal: 'Goal',
  project: 'Project',
  team: 'Team',
  calendarEvent: 'Meeting',
  meeting: 'Loom meeting',
  video: 'Loom video',
  document: 'Document',
};

const KNOWLEDGE_TYPES = new Set<ContextItemType>(['page', 'blogPost', 'whiteboard', 'video', 'document']);
const PRIORITY_RANK: Record<string, number> = { Highest: 0, High: 1, Medium: 2, Low: 3, Lowest: 4 };

const isSubject = (ref: PersonRef | undefined, subjectId: string) => accountIdOf(ref?.id) === subjectId;
const toPerson = (ref: PersonRef | undefined): Person | undefined => {
  const accountId = accountIdOf(ref?.id);
  return accountId ? { accountId, name: ref?.name || 'Unknown user' } : undefined;
};

/** Pack items without successors, before scoring. */
export function classifyItems(ctx: GatheredContext, now: Date): Record<SectionId, PackItem[]> {
  const subjectId = ctx.subject.accountId;
  const first = firstName(ctx.subject.name);
  const sections: Record<SectionId, PackItem[]> = { openWork: [], inFlightCode: [], knowledge: [], commitments: [] };
  const base = (i: ContextItem, why: string, needsSuccessor = true): PackItem => ({
    id: i.id,
    type: i.type,
    typeLabel: TYPE_LABEL[i.type] ?? 'Item',
    title: i.title,
    ...(i.key ? { key: i.key } : {}),
    ...(i.url ? { url: i.url } : {}),
    ...(i.status ? { status: i.status } : {}),
    ...(i.dueAt ? { dueAt: i.dueAt } : {}),
    why,
    origin: 'graph',
    needsSuccessor,
    successors: [],
  });

  // Open work: the graph's assigned items merged with Jira's open-work search (by key).
  const graphWork = new Map<string, ContextItem>();
  for (const i of ctx.items) if (i.type === 'workItem' && i.key && (i.relationships.includes('assignee') || isSubject(i.assignee, subjectId))) graphWork.set(i.key, i);
  const jiraOpen = Object.values(ctx.jira).filter((w) => w.assignee?.accountId === subjectId && w.statusCategory !== 'done');
  const keys = new Set([...graphWork.keys(), ...jiraOpen.map((w) => w.key)]);
  for (const key of keys) {
    const g = graphWork.get(key);
    const w = ctx.jira[key];
    const open = w ? w.statusCategory !== 'done' && w.assignee?.accountId === subjectId : !ctx.jiraOpenWorkKnown && !looksDone(g?.status, g?.resolvedAt);
    if (!open) continue;
    const item: PackItem = g ? base(g, `Assigned to ${first}`) : jiraItem(w!, first);
    if (w) {
      item.typeLabel = w.issueType ?? item.typeLabel;
      item.status = w.statusName;
      if (w.dueDate) item.dueAt = w.dueDate;
      if (w.priority) item.priority = w.priority;
      if (!item.url && w.url) item.url = w.url;
      item.origin = g ? 'both' : 'jira';
      if (!g) item.originNote = 'From Jira directly: Teamwork Graph hasn\'t indexed it yet';
    }
    sections.openWork.push(item);
  }

  for (const i of ctx.items) {
    if (i.type === 'pullRequest' && /^(open|draft)$/i.test(i.status ?? '') && (isSubject(i.author, subjectId) || i.relationships.includes('contributor'))) {
      sections.inFlightCode.push(base(i, isSubject(i.author, subjectId) ? `Opened by ${first}` : `${first} is involved`));
    } else if (KNOWLEDGE_TYPES.has(i.type) && !/trash|deleted|archived/i.test(i.status ?? '')) {
      const created = i.relationships.includes('creator') || isSubject(i.author, subjectId);
      const owned = isSubject(i.owner, subjectId);
      if (created || owned) sections.knowledge.push(base(i, owned ? `Owned by ${first}` : `Created by ${first}`));
    } else if ((i.type === 'goal' || i.type === 'project') && isSubject(i.owner, subjectId) && !looksDone(i.status) && !/completed|cancel|archived/i.test(i.status ?? '')) {
      sections.commitments.push(base(i, `Owned by ${first}`));
    } else if ((i.type === 'calendarEvent' || i.type === 'meeting') && isSubject(i.author, subjectId) && i.createdAt && Date.parse(i.createdAt) >= now.getTime()) {
      const item = base(i, `${first} runs it`);
      item.dueAt = i.createdAt;
      sections.commitments.push(item);
    } else if (i.type === 'team' && i.relationships.includes('member')) {
      sections.commitments.push(base(i, `${first} is a member`, false));
    }
  }

  sections.openWork.sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999') || (PRIORITY_RANK[a.priority ?? ''] ?? 5) - (PRIORITY_RANK[b.priority ?? ''] ?? 5) || (a.key ?? '').localeCompare(b.key ?? '', undefined, { numeric: true }));
  const COMMIT_ORDER = ['goal', 'project', 'calendarEvent', 'meeting', 'team'];
  sections.commitments.sort((a, b) => COMMIT_ORDER.indexOf(a.type) - COMMIT_ORDER.indexOf(b.type) || a.title.localeCompare(b.title));
  sections.knowledge.sort((a, b) => a.title.localeCompare(b.title));
  return sections;
}

function jiraItem(w: JiraWork, first: string): PackItem {
  return { id: `jira-issue:${w.id}`, type: 'workItem', typeLabel: w.issueType ?? 'Work item', title: w.summary, key: w.key, ...(w.url ? { url: w.url } : {}), why: `Assigned to ${first}`, origin: 'jira', needsSuccessor: true, successors: [] };
}

const sig = (p: Person | undefined, kind: Signal['kind'], label: string, count?: number): Signal[] => (p && !p.app ? [{ accountId: p.accountId, name: p.name, kind, label, ...(count ? { count } : {}) }] : []);

/** Item-level signals: people tied to this specific item. */
export function itemSignals(item: PackItem, ctx: GatheredContext): Signal[] {
  const subjectId = ctx.subject.accountId;
  const out: Signal[] = [];
  const g = ctx.items.find((i) => i.id === item.id);
  if (item.type === 'workItem') {
    const w = item.key ? ctx.jira[item.key] : undefined;
    if (w) {
      for (const c of w.commenters) out.push(...sig(c, 'commented', `Commented on ${w.key}`, c.count));
      out.push(...sig(w.reporter, 'reported', `Reported ${w.key}`));
      for (const l of w.links) {
        if (!l.assignee || l.statusCategory === 'done') continue;
        if (l.direction === 'blocks') out.push(...sig(l.assignee, 'waitingOnThis', `Waiting on this (${l.key})`));
        else out.push(...sig(l.assignee, 'linkedWork', l.direction === 'blockedBy' ? `Works on its blocker ${l.key}` : `Works on linked ${l.key}`));
      }
      if (w.parent) {
        const epicName = w.parent.summary ? `"${w.parent.summary}"` : w.parent.key;
        out.push(...sig(ctx.epicOwners[w.parent.key], 'epicOwner', `Owns the epic ${epicName}`));
        const peers = countBy((ctx.epicPeers[w.parent.key] ?? []).filter((p) => p.key !== w.key && p.statusCategory !== 'done').map((p) => p.assignee));
        for (const [p, n] of peers) out.push(...sig(p, 'sameEpic', `Works on ${n} other item${n === 1 ? '' : 's'} in ${epicName}`, n));
      }
      if (w.isEpic) {
        const kids = countBy((ctx.epicPeers[w.key] ?? []).filter((p) => p.statusCategory !== 'done').map((p) => p.assignee));
        for (const [p, n] of kids) out.push(...sig(p, 'epicChildren', `Works on ${n} item${n === 1 ? '' : 's'} in this epic`, n));
      }
    } else if (g) {
      out.push(...sig(toPerson(g.reporter), 'reported', `Reported ${g.key ?? 'it'}`));
    }
  } else if (item.type === 'pullRequest') {
    for (const r of g?.reviewers ?? []) out.push(...sig(toPerson(r), 'reviewer', 'Reviews this pull request'));
  } else if (KNOWLEDGE_TYPES.has(item.type)) {
    for (const p of ctx.pageContributors[item.id] ?? []) out.push(...sig(p, 'coEdited', `Edited this ${item.typeLabel.toLowerCase()}`));
    for (const ref of [g?.author, g?.owner]) out.push(...sig(toPerson(ref), 'coEdited', ref === g?.owner ? 'Owns it' : 'Created it'));
  } else if (item.type === 'calendarEvent') {
    for (const a of g?.attendees ?? []) out.push(...sig(toPerson(a), 'attendee', 'Attends it'));
  }
  return out.filter((s) => s.accountId !== subjectId);
}

function countBy(people: Array<Person | undefined>): Array<[Person, number]> {
  const m = new Map<string, [Person, number]>();
  for (const p of people) if (p) m.set(p.accountId, [p, (m.get(p.accountId)?.[1] ?? 0) + 1]);
  return [...m.values()];
}

/** Person-level signals (shared teams, collaboration across the pack), the same for every item. */
export function personSignals(ctx: GatheredContext, perItem: ReadonlyMap<string, Signal[]>): Map<string, Signal[]> {
  const subjectId = ctx.subject.accountId;
  const first = firstName(ctx.subject.name);
  const out = new Map<string, Signal[]>();
  const add = (s: Signal) => out.set(s.accountId, [...(out.get(s.accountId) ?? []), s]);

  const teamsOf = new Map<string, { name: string; teams: string[] }>();
  for (const t of ctx.teams) {
    for (const m of t.members) {
      if (m.accountId === subjectId) continue;
      const e = teamsOf.get(m.accountId) ?? { name: m.name, teams: [] };
      e.teams.push(t.name);
      teamsOf.set(m.accountId, e);
    }
  }
  for (const [accountId, { name, teams }] of teamsOf) add({ accountId, name, kind: 'sameTeam', label: `Same team: ${teams[0]}${teams.length > 1 ? ` (+${teams.length - 1} more)` : ''}` });

  const shared = new Map<string, { name: string; items: Set<string> }>();
  for (const [itemId, signals] of perItem) {
    for (const s of signals) {
      const e = shared.get(s.accountId) ?? { name: s.name, items: new Set<string>() };
      e.items.add(itemId);
      shared.set(s.accountId, e);
    }
  }
  for (const [accountId, { name, items }] of shared) if (items.size >= 2) add({ accountId, name, kind: 'collaborator', label: `Works with ${first} on ${items.size} items`, count: items.size });
  return out;
}

/** Everyone with a signal anywhere, most connected first: the people worth looking up (profile, workload). */
export function candidatePool(ctx: GatheredContext, now: Date, limit = 15): Person[] {
  const sections = classifyItems(ctx, now);
  const perItem = new Map<string, Signal[]>();
  for (const item of Object.values(sections).flat()) if (item.needsSuccessor) perItem.set(item.id, itemSignals(item, ctx));
  const score = new Map<string, { name: string; relation: number; social: number }>();
  const bump = (s: Signal, field: 'relation' | 'social') => {
    const e = score.get(s.accountId) ?? { name: s.name, relation: 0, social: 0 };
    e[field] += 1;
    score.set(s.accountId, e);
  };
  for (const signals of perItem.values()) for (const s of signals) bump(s, 'relation');
  for (const signals of personSignals(ctx, perItem).values()) for (const s of signals) bump(s, 'social');
  return [...score]
    .sort((a, b) => b[1].relation - a[1].relation || b[1].social - a[1].social || a[1].name.localeCompare(b[1].name) || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([accountId, e]) => ({ accountId, name: e.name }));
}

/** Which pack sections each source feeds. Missing sources (a gather step that failed outright) count as failed. */
const SOURCE_SECTIONS: ReadonlyArray<{ id: string; label: string; sections: SectionId[] }> = [
  { id: 'userCreatedContent', label: 'Created pages and posts', sections: ['knowledge'] },
  { id: 'userCreatedLoomVideos', label: 'Created Loom videos', sections: ['knowledge'] },
  { id: 'pageContributors', label: 'Page editors', sections: ['knowledge'] },
  { id: 'userPullRequests', label: 'Pull requests', sections: ['inFlightCode'] },
  { id: 'userWorkQuery', label: 'All work (goals, projects, pull requests)', sections: ['inFlightCode', 'commitments'] },
  { id: 'userTeams', label: 'Teams', sections: ['commitments'] },
  { id: 'userCalendarEvents', label: 'Calendar events', sections: ['commitments'] },
  { id: 'userLoomMeetings', label: 'Loom meetings', sections: ['commitments'] },
];

export function sectionGaps(ctx: GatheredContext): Partial<Record<SectionId, string[]>> {
  const byId = new Map(ctx.sources.map((s) => [s.id, s]));
  const gaps: Partial<Record<SectionId, string[]>> = {};
  const add = (section: SectionId, label: string) => {
    const list = (gaps[section] ??= []);
    if (!list.includes(label)) list.push(label);
  };
  for (const src of SOURCE_SECTIONS) {
    if (byId.get(src.id)?.ok !== true) for (const section of src.sections) add(section, src.label);
  }
  // Open work: Jira is authoritative; the graph only matters when Jira couldn't be read.
  const jiraOk = byId.get('jiraOpenWork')?.ok === true && ctx.jiraOpenWorkKnown;
  if (!jiraOk) add('openWork', byId.get('userAssignedWorkItems')?.ok === true ? 'Open work from Jira (statuses come from Teamwork Graph)' : 'Open work (Teamwork Graph and Jira)');
  return gaps;
}

/**
 * Where Baton stopped reading at its own limits. Nothing failed, so these aren't gaps, but a pack must
 * never look complete when it isn't.
 */
export function sectionLimits(ctx: GatheredContext, openWork: number): Partial<Record<SectionId, string>> {
  const byId = new Map(ctx.sources.map((s) => [s.id, s]));
  const limits: Partial<Record<SectionId, string>> = {};
  if (byId.get('jiraOpenWork')?.more) {
    const total = ctx.jiraOpenWorkTotal !== undefined && ctx.jiraOpenWorkTotal > openWork ? `about ${ctx.jiraOpenWorkTotal}` : `more than ${openWork}`;
    limits.openWork = `${firstName(ctx.subject.name)} has ${total} open work items. Baton read ${openWork} of them, the earliest due dates first; the rest aren't included.`;
  }
  for (const section of SECTION_IDS) {
    const labels = SOURCE_SECTIONS.filter((src) => src.sections.includes(section) && byId.get(src.id)?.ok && byId.get(src.id)?.more).map((src) => src.label);
    if (labels.length) limits[section] = `Teamwork Graph has more than Baton reads at once, so some items may be missing here (${labels.join(', ')}).`;
  }
  return limits;
}

export function buildPack(ctx: GatheredContext, opts: { now: Date; lastDay?: string }): Pack {
  const sections = classifyItems(ctx, opts.now);
  const all = Object.values(sections).flat();
  const perItem = new Map<string, Signal[]>();
  for (const item of all) if (item.needsSuccessor) perItem.set(item.id, itemSignals(item, ctx));
  const social = personSignals(ctx, perItem);
  const socialSignals = [...social.values()].flat();

  for (const item of all) {
    if (!item.needsSuccessor) continue;
    item.successors = scoreItem([...(perItem.get(item.id) ?? []), ...socialSignals], { subjectId: ctx.subject.accountId, profiles: ctx.candidates, requireProfile: Object.keys(ctx.candidates).length > 0 });
  }

  const solo = all.every((i) => i.successors.length === 0);
  const first = firstName(ctx.subject.name);
  const teamNames = ctx.teams.map((t) => t.name).slice(0, 3);
  const limits = sectionLimits(ctx, sections.openWork.length);
  return {
    version: 1,
    subject: ctx.subject,
    builtAt: opts.now.toISOString(),
    ...(opts.lastDay ? { lastDay: opts.lastDay } : {}),
    sections,
    risks: findRisks(sections, ctx, opts),
    solo,
    gaps: sectionGaps(ctx),
    ...(ctx.sources.some((s) => !s.ok && s.busy) ? { busy: true } : {}),
    ...(Object.keys(limits).length ? { limits } : {}),
    ...(solo ? { soloHint: `Baton found nobody who works with ${first} yet, so choose a teammate for each item.${teamNames.length ? ` ${first}'s teams: ${teamNames.join(', ')}.` : ''}` } : {}),
    sources: ctx.sources,
  };
}

export const SECTION_IDS = SECTIONS.map((s) => s.id);

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** One line per item and risk, for checking a pack from the logs (development only: it has names). */
export function packDigest(pack: Pack): { sections: Record<string, string[]>; risks: string[] } {
  const sections: Record<string, string[]> = {};
  for (const [id, items] of Object.entries(pack.sections)) {
    sections[id] = items.slice(0, 40).map((i) => {
      const top = i.successors[0];
      const who = !i.needsSuccessor ? '' : top ? ` → ${top.name} (${top.confidence}, ${top.score}: ${top.reasons.slice(0, 3).join('; ')})` : ' → none';
      return cut(`${i.key ? `${i.key} ` : ''}${cut(i.title, 40)} [${i.typeLabel}${i.status ? `, ${i.status}` : ''}${i.dueAt ? `, due ${i.dueAt.slice(0, 10)}` : ''}${i.origin === 'jira' ? ', jira-only' : ''}]${who}`, 260);
    });
  }
  return { sections, risks: pack.risks.map((r) => cut(`${r.severity} ${r.kind}: ${r.title}`, 160)) };
}
