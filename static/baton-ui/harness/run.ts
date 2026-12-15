// Dev-only: a simulated hand-over for the harness, built with the real planner and content builders
// from src/core so the dialog, the run and the panel show what the app would. Jira is pretended:
// most work is still the subject's, one item is already its new owner's, one changed hands, and one
// comment fails on the first try so the retry can be seen.

import { commentAdf } from '../../../src/core/handoverContent';
import { classifyAssignee, changedNote, contentFor, executionCounts, executionState, newExecution, nextStep, planItems, retryFailed, type AuditEntry, type Execution, type ItemTask } from '../../../src/core/execute';
import type { Pack } from '../../../src/core/handoff';
import type { Review } from '../../../src/core/review';
import { adfToText } from '../../../src/core/text';
import type { ExecutionView, HandOverPreview, HandoffPanel, Person } from '../../../src/shared/defs';
import { PEOPLE, SUBJECT } from './data';

const SITE = 'https://example.atlassian.net';
const PROJECTS = [
  { id: '10001', key: 'PHX', name: 'Phoenix Payments' },
  { id: '10002', key: 'OPS', name: 'Platform Ops' },
];
const SPACES = [
  { id: '98305', key: 'PHX', name: 'Phoenix Payments' },
  { id: '98306', key: 'ENG', name: 'Engineering' },
];
const OTHER: Person = PEOPLE.find((p) => p.name === 'Devon Okafor')!;
const BY: Person = { accountId: 'acc-lead', name: 'Jordan Lee' };

/** Who each Jira item is assigned to "now": the subject, except the 2nd (already moved) and 4th (someone else took it). */
function currentOwners(items: ItemTask[]): Map<string, Person | null> {
  const out = new Map<string, Person | null>();
  items
    .filter((t) => t.action === 'reassign')
    .forEach((t, n) => out.set(t.itemId, n === 1 ? t.successor : n === 3 ? OTHER : SUBJECT));
  return out;
}

function classify(items: ItemTask[]): { items: ItemTask[]; owners: Map<string, Person | null> } {
  const owners = currentOwners(items);
  for (const t of items) {
    if (t.action !== 'reassign') continue;
    const now = owners.get(t.itemId) ?? null;
    t.action = classifyAssignee(now, SUBJECT.accountId, t.successor);
    if (t.action === 'changed') Object.assign(t, { status: 'skipped', note: changedNote(now) });
    if (t.action === 'already') t.note = `Already assigned to ${t.successor!.name}: they get the comment only.`;
  }
  return { items, owners };
}

export function preview(id: string, pack: Pack, review: Review): HandOverPreview {
  const { items, owners } = classify(planItems(pack, review));
  const content = contentFor(pack, review, items);
  const draft = newExecution({ handoffId: id, by: BY, subject: SUBJECT, reason: 'leave', lastDay: '2026-12-19', now: new Date(), project: PROJECTS[0], space: SPACES[0], items, content });
  const sample = items.find((t) => t.action === 'reassign');
  const count = (a: ItemTask['action']) => items.filter((t) => t.action === a).length;
  return {
    by: BY,
    subject: SUBJECT,
    items: items.map((t) => ({ itemId: t.itemId, section: t.section, typeLabel: t.typeLabel, title: t.title, ...(t.key ? { key: t.key } : {}), ...(t.url ? { url: t.url } : {}), successor: t.successor, ...(owners.has(t.itemId) ? { current: owners.get(t.itemId) ?? null } : {}), action: t.action, ...(t.note ? { note: t.note } : {}) })),
    counts: { reassign: count('reassign'), already: count('already'), changed: count('changed'), unowned: count('unowned'), list: count('list'), people: new Set(items.filter((t) => t.action === 'reassign').map((t) => t.successor!.accountId)).size },
    projects: PROJECTS,
    defaultProjectId: PROJECTS[0].id,
    confluence: { access: 'ok', spaces: SPACES, defaultSpaceId: SPACES[0].id },
    trackerSummary: draft.tracker.summary,
    pageTitle: draft.page.title,
    decisions: content.decisions.length,
    risks: content.risks.length,
    ...(content.notCovered ? { notCovered: content.notCovered } : {}),
    ...(sample ? { comment: { key: sample.key!, text: adfToText(commentAdf(draft, sample)) } } : {}),
    blockers: [],
  };
}

export interface Run {
  exec: Execution;
  audit: AuditEntry[];
}

export function start(id: string, pack: Pack, review: Review, choice: { projectId: string; spaceId: string | null }): Run {
  const { items } = classify(planItems(pack, review));
  const project = PROJECTS.find((p) => p.id === choice.projectId) ?? PROJECTS[0];
  const space = SPACES.find((s) => s.id === choice.spaceId) ?? null;
  const exec = newExecution({ handoffId: id, by: BY, subject: SUBJECT, reason: 'leave', lastDay: '2026-12-19', now: new Date(), project, space, ...(space ? {} : { noPageNote: 'No handover page was chosen, so the Handoff work item holds the whole handover.' }), items, content: contentFor(pack, review, items) });
  const n = items.filter((t) => t.status === 'pending').length;
  return { exec, audit: [{ at: exec.startedAt, by: BY.accountId, action: 'run.start', target: `${items.length} items`, ok: true, detail: `${n} work items to change; Handoff work item in ${project.key}; ${space ? `handover page in ${space.key}` : 'no handover page'}` }] };
}

const log = (run: Run, e: Omit<AuditEntry, 'at' | 'by'>) => run.audit.push({ at: new Date().toISOString(), by: BY.accountId, ...e });

/** One step, as the server would run it. The 3rd work item's comment fails the first time. */
export function step(run: Run): void {
  const { exec } = run;
  const s = nextStep(exec);
  if (!s) return;
  if (s.kind === 'tracker') {
    Object.assign(exec.tracker, { status: 'done', attempts: 1, key: 'PHX-120', id: '10120', url: `${SITE}/browse/PHX-120` });
    exec.siteUrl = SITE;
    log(run, { action: 'tracker.create', target: 'PHX-120', url: exec.tracker.url, ok: true, detail: `Task in ${exec.tracker.project.name}` });
  } else if (s.kind === 'page') {
    const url = `${SITE}/wiki/spaces/${exec.page.space!.key}/pages/123456/Handover`;
    Object.assign(exec.page, { status: 'done', attempts: 1, id: '123456', version: 1, url });
    log(run, { action: 'page.create', target: exec.page.title, url, ok: true, detail: `In ${exec.page.space!.name}` });
  } else if (s.kind === 'items') {
    const work = exec.items.filter((t) => t.action === 'reassign' || t.action === 'already');
    for (const i of s.indexes) {
      const t = exec.items[i];
      t.attempts++;
      const before = t.action === 'already' ? t.successor : SUBJECT;
      if (t.action === 'reassign' && !t.assignee) {
        t.assignee = { before, after: t.successor };
        log(run, { action: 'item.reassign', target: t.key!, url: t.url, before: before?.name ?? 'Unassigned', after: t.successor!.name, ok: true });
      } else t.assignee ??= { before, after: before };
      if (work.indexOf(t) === 2 && t.attempts === 1) {
        t.status = 'failed';
        t.error = `Reassigned, but the comment failed: Jira didn't add the comment on ${t.key} (503): Service Unavailable`;
        log(run, { action: 'item.comment', target: t.key!, ok: false, detail: t.error });
        continue;
      }
      Object.assign(t, { status: 'done', commentId: `c-${i}` });
      delete t.error;
      log(run, { action: 'item.comment', target: t.key!, url: t.url, ok: true, detail: `For ${t.successor!.name}` });
    }
  } else {
    exec.finishedAt = new Date().toISOString();
    Object.assign(exec.finish, { status: 'done', attempts: exec.finish.attempts + 1 });
    const c = executionCounts(exec);
    log(run, { action: 'tracker.update', target: 'PHX-120', url: exec.tracker.url, ok: true, detail: `Results added: ${c.reassigned} reassigned, ${c.commented} comments${c.failed ? `, ${c.failed} not done` : ''}` });
  }
  exec.updatedAt = new Date().toISOString();
}

export function retry(run: Run): number {
  const n = retryFailed(run.exec, new Date());
  if (n) log(run, { action: 'run.retry', target: `${n} step${n === 1 ? '' : 's'}`, ok: true });
  return n;
}

export const viewOf = (run: Run): ExecutionView => ({ ...run.exec, state: executionState(run.exec), counts: executionCounts(run.exec), audit: run.audit });

export function panel(run: Run, own: boolean, viewer: Person): HandoffPanel {
  const { exec } = run;
  return {
    kind: 'handoff',
    own,
    id: exec.handoffId,
    subject: exec.subject,
    by: exec.by,
    reason: exec.reason,
    ...(exec.lastDay ? { lastDay: exec.lastDay } : {}),
    status: executionState(exec) === 'running' ? 'handing-over' : 'handed-over',
    state: executionState(exec),
    counts: executionCounts(exec),
    ...(exec.page.url ? { page: { title: exec.page.title, url: exec.page.url } } : {}),
    ...(exec.finishedAt ? { finishedAt: exec.finishedAt } : {}),
    failed: own ? exec.items.filter((t) => t.status === 'failed').map((t) => ({ title: t.title, ...(t.key ? { key: t.key } : {}), error: t.error ?? 'Failed' })) : [],
    yours: exec.items.filter((t) => t.successor?.accountId === viewer.accountId && t.action !== 'changed').map((t) => ({ title: t.title, typeLabel: t.typeLabel, ...(t.key ? { key: t.key } : {}), ...(t.url ? { url: t.url } : {}) })),
  };
}

/** Runs every step that's left (a failed one stays failed until a retry). */
export function runAll(run: Run): void {
  for (let i = 0; i < 50 && nextStep(run.exec); i++) step(run);
}
