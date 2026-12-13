// Handoff risks: what could go wrong when this person leaves. Pure: no Forge imports.

import { accountIdOf, firstName, type GatheredContext, type PackItem, type Risk, type RiskKind, type SectionId, type Severity } from './handoff';

const DAY = 86_400_000;

/** Whole days from `now` to a date (`2026-12-20` or an ISO time), comparing UTC calendar days. */
export function daysUntil(date: string, now: Date): number {
  const d = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  const n = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((d - n) / DAY);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const label = (i: PackItem) => (i.key ? `${i.key} "${i.title}"` : `"${i.title}"`);

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
const KIND_ORDER: RiskKind[] = ['blocking-others', 'overdue', 'due-soon', 'due-after-leaving', 'no-reviewer', 'blocked', 'single-reviewer', 'meeting-lead', 'single-owner'];

function dueRisk(item: PackItem, first: string, now: Date, lastDay?: string): Risk | null {
  if (!item.dueAt) return null;
  const days = daysUntil(item.dueAt, now);
  const base = { itemIds: [item.id] };
  if (days < 0) return { ...base, id: `overdue:${item.id}`, kind: 'overdue', severity: 'high', title: `${item.key ?? item.title} is overdue`, detail: `${label(item)} was due ${plural(-days, 'day')} ago.` };
  if (lastDay) {
    const afterLeaving = daysUntil(item.dueAt, new Date(`${lastDay.slice(0, 10)}T00:00:00Z`));
    if (afterLeaving > 0 && afterLeaving <= 30)
      return {
        ...base,
        id: `due-after-leaving:${item.id}`,
        kind: 'due-after-leaving',
        severity: afterLeaving <= 7 ? 'high' : 'medium',
        title: `${item.key ?? item.title} is due after ${first} leaves`,
        detail: `${label(item)} is due ${plural(afterLeaving, 'day')} after ${first}'s last day.`,
      };
  }
  if (days <= 14)
    return {
      ...base,
      id: `due-soon:${item.id}`,
      kind: 'due-soon',
      severity: days <= 7 ? 'high' : 'medium',
      title: `${item.key ?? item.title} is due ${days === 0 ? 'today' : `in ${plural(days, 'day')}`}`,
      detail: `${label(item)} is due on ${item.dueAt.slice(0, 10)}.`,
    };
  return null;
}

export function findRisks(sections: Readonly<Record<SectionId, PackItem[]>>, ctx: GatheredContext, opts: { now: Date; lastDay?: string }): Risk[] {
  const subjectId = ctx.subject.accountId;
  const first = firstName(ctx.subject.name);
  const risks: Risk[] = [];

  for (const item of sections.openWork) {
    const w = item.key ? ctx.jira[item.key] : undefined;
    if (w) {
      const waiting = w.links.filter((l) => l.direction === 'blocks' && l.statusCategory !== 'done' && l.assignee && l.assignee.accountId !== subjectId);
      if (waiting.length) {
        const who = [...new Set(waiting.map((l) => l.assignee!.name))];
        risks.push({
          id: `blocking-others:${item.id}`,
          kind: 'blocking-others',
          severity: 'high',
          title: `${who.join(' and ')} ${who.length === 1 ? 'is' : 'are'} waiting on ${item.key}`,
          detail: `${label(item)} blocks ${waiting.map((l) => `${l.key}${l.summary ? ` "${l.summary}"` : ''} (${l.assignee!.name})`).join(', ')}.`,
          itemIds: [item.id],
        });
      }
      for (const l of w.links.filter((x) => x.direction === 'blockedBy' && x.statusCategory !== 'done')) {
        risks.push({
          id: `blocked:${item.id}:${l.key}`,
          kind: 'blocked',
          severity: 'medium',
          title: `${item.key} is blocked by ${l.key}`,
          detail: `${l.key}${l.summary ? ` "${l.summary}"` : ''} is ${l.statusName ?? 'still open'}${l.assignee ? `, with ${l.assignee.accountId === subjectId ? first : l.assignee.name}` : ', unassigned'}.`,
          itemIds: [item.id],
        });
      }
    }
  }

  for (const item of [...sections.openWork, ...sections.commitments.filter((i) => i.type === 'goal' || i.type === 'project')]) {
    const r = dueRisk(item, first, opts.now, opts.lastDay);
    if (r) risks.push(r);
  }

  const graphById = new Map(ctx.items.map((i) => [i.id, i]));
  for (const item of sections.inFlightCode) {
    const reviewers = (graphById.get(item.id)?.reviewers ?? []).filter((r) => accountIdOf(r.id) !== subjectId);
    if (reviewers.length === 0)
      risks.push({ id: `no-reviewer:${item.id}`, kind: 'no-reviewer', severity: 'high', title: `${item.key ?? 'A pull request'} has no other reviewer`, detail: `Nobody but ${first} is on ${label(item)}.`, itemIds: [item.id] });
    else if (reviewers.length === 1)
      risks.push({ id: `single-reviewer:${item.id}`, kind: 'single-reviewer', severity: 'medium', title: `${item.key ?? 'A pull request'} has a single reviewer`, detail: `Only ${reviewers[0].name ?? 'one person'} reviews ${label(item)}.`, itemIds: [item.id] });
  }

  for (const item of sections.knowledge) {
    const contributors = ctx.pageContributors[item.id];
    if (!contributors) continue; // unknown: no claim either way
    if (contributors.every((p) => p.accountId === subjectId))
      risks.push({ id: `single-owner:${item.id}`, kind: 'single-owner', severity: 'medium', title: `Only ${first} has worked on "${item.title}"`, detail: `Nobody else has edited this ${item.typeLabel.toLowerCase()}.`, itemIds: [item.id] });
  }

  for (const item of sections.commitments.filter((i) => i.type === 'calendarEvent' || i.type === 'meeting')) {
    risks.push({ id: `meeting-lead:${item.id}`, kind: 'meeting-lead', severity: 'medium', title: `${first} runs "${item.title}"`, detail: `It's on ${item.dueAt?.slice(0, 10) ?? 'an upcoming date'}; someone else needs to host it.`, itemIds: [item.id] });
  }

  // Stable sort: within a kind, risks keep pack order (open work is soonest-due first).
  return risks.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}
