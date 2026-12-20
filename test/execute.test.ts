import { describe, expect, it } from 'vitest';
import {
  classifyAssignee,
  contentFor,
  defaultProject,
  defaultSpace,
  executionCounts,
  executionState,
  markerText,
  newExecution,
  nextStep,
  originOf,
  pickTrackerType,
  planItems,
  isHandoverTitle,
  isTrackerOf,
  pageTitle,
  refOf,
  retryFailed,
  type Execution,
} from '../src/core/execute';
import { commentAdf, esc, pageStorage, trackerAdf } from '../src/core/handoverContent';
import type { Pack } from '../src/core/handoff';
import { buildPack } from '../src/core/pack';
import { applyReviewChanges, emptyReview } from '../src/core/review';
import { adfSignature, adfToText, storageToText } from '../src/core/text';
import { ADA, ALANA, CASSI, demoContext, ME, NOW } from './handoffContext';

const pack: Pack = buildPack(demoContext(), { now: NOW });
pack.ai = {
  status: 'ready', startedAt: NOW.toISOString(), decisionsStatus: 'ok', documents: 2, rejected: 0, summaryStatus: 'ok', calls: [], inputTokens: 0, outputTokens: 0,
  decisions: [
    { id: 'd1', decision: 'Cap retries at three.', quote: 'We cap retries at three attempts, after 1 minute, 10 minutes and 1 hour', sourceId: 'comment:1', sourceKind: 'comment', sourceTitle: 'Retry soft-declined card payments', key: 'PHX-5', url: 'https://example.atlassian.net/browse/PHX-5', createdAt: '2026-12-04T10:00:00Z' },
    { id: 'd2', decision: 'Drop it.', quote: 'We will not retry hard declines <ever> & that is final', sourceId: 'comment:2', sourceKind: 'comment', sourceTitle: 'x', key: 'PHX-7' },
  ],
  summary: { overview: [{ text: 'Sam owns the card retry work.', refs: [] }], risks: [] },
};

const id = '1576b75c-fc37-4389-8e9a-388e9d75da29';
const PROJECT = { id: '10001', key: 'PHX', name: 'Phoenix Payments' };
const SPACE = { id: '98305', key: 'PHX', name: 'Phoenix Payments' };

function execution(review = emptyReview(), space: typeof SPACE | null = SPACE): Execution {
  const items = planItems(pack, review);
  return newExecution({ handoffId: id, by: ME, subject: ME, reason: 'leave', lastDay: '2026-12-18', now: NOW, project: PROJECT, space, items, content: contentFor(pack, review, items) });
}

describe('planItems', () => {
  it('reassigns Jira work with a successor, lists everything else, and skips teams', () => {
    const tasks = planItems(pack);
    const work = tasks.filter((t) => t.section === 'openWork');
    expect(work.length).toBe(pack.sections.openWork.length);
    for (const t of work) expect(t.action).toBe(t.successor ? 'reassign' : 'unowned');
    for (const t of tasks.filter((t) => t.section !== 'openWork')) expect(t.action).toBe('list');
    expect(tasks.some((t) => t.typeLabel === 'Team')).toBe(false);
    // Only reassignments are run; the rest are listed on the page and tracker.
    for (const t of tasks) expect(t.status).toBe(t.action === 'reassign' ? 'pending' : 'skipped');
  });

  it('follows the review: excluded items vanish, cleared successors become unowned, chosen people have no reasons', () => {
    const [a, b, c] = pack.sections.openWork;
    const res = applyReviewChanges(pack, emptyReview(), { items: [{ itemId: a.id, include: false }, { itemId: b.id, successor: null }, { itemId: c.id, successor: CASSI }] }, NOW);
    if ('error' in res) throw new Error(res.error);
    const tasks = planItems(pack, res.review);
    expect(tasks.find((t) => t.itemId === a.id)).toBeUndefined();
    expect(tasks.find((t) => t.itemId === b.id)).toMatchObject({ action: 'unowned', status: 'skipped', successor: null });
    const chosen = tasks.find((t) => t.itemId === c.id)!;
    expect(chosen).toMatchObject({ action: 'reassign', successor: CASSI });
    expect(chosen.reasons).toEqual(c.successors.find((s) => s.accountId === CASSI.accountId)?.reasons.slice(0, 3) ?? []);
  });
});

describe('classifyAssignee', () => {
  it('reassigns only work still assigned to the person leaving', () => {
    expect(classifyAssignee(ME, ME.accountId, ADA)).toBe('reassign');
    expect(classifyAssignee(ADA, ME.accountId, ADA)).toBe('already');
    expect(classifyAssignee(ALANA, ME.accountId, ADA)).toBe('changed');
    expect(classifyAssignee(null, ME.accountId, ADA)).toBe('changed');
    expect(classifyAssignee(ME, ME.accountId, null)).toBe('unowned');
  });
});

describe('running order and state', () => {
  it('runs the tracker, then the page, then items in batches, then the finish', () => {
    const exec = execution();
    expect(nextStep(exec)).toEqual({ kind: 'tracker' });
    exec.tracker.status = 'done';
    expect(nextStep(exec)).toEqual({ kind: 'page' });
    exec.page.status = 'failed';
    const step = nextStep(exec, 2);
    expect(step?.kind).toBe('items');
    const pending = exec.items.filter((t) => t.status === 'pending').length;
    for (const t of exec.items) if (t.status === 'pending') t.status = 'done';
    expect(nextStep(exec)).toEqual({ kind: 'finish' });
    expect(executionState(exec)).toBe('running');
    exec.finish.status = 'done';
    expect(nextStep(exec)).toBeNull();
    expect(executionState(exec)).toBe('partial');
    expect(pending).toBeGreaterThan(0);
  });

  it('skips the page when there is no space, with the reason', () => {
    const exec = execution(emptyReview(), null);
    expect(exec.page).toMatchObject({ status: 'skipped' });
    exec.tracker.status = 'done';
    expect(nextStep(exec)?.kind).toBe('items');
  });

  it('retries failed steps and updates the tracker again', () => {
    const exec = execution();
    exec.tracker.status = 'done';
    exec.page.status = 'done';
    exec.items.forEach((t, i) => (t.status = t.status === 'pending' ? (i === 0 ? 'failed' : 'done') : t.status));
    exec.items[0].error = 'Jira said no';
    exec.finish.status = 'done';
    exec.finishedAt = NOW.toISOString();
    expect(executionState(exec)).toBe('partial');
    expect(retryFailed(exec, NOW)).toBe(1);
    expect(exec.items[0]).toMatchObject({ status: 'pending' });
    expect(exec.items[0].error).toBeUndefined();
    expect(exec.finish.status).toBe('pending');
    expect(exec.finishedAt).toBeUndefined();
    expect(nextStep(exec)).toEqual({ kind: 'items', indexes: [0] });
  });

  it('counts what changed', () => {
    const exec = execution();
    const runnable = exec.items.filter((t) => t.action === 'reassign');
    runnable[0].status = 'done';
    runnable[0].assignee = { before: ME, after: runnable[0].successor };
    runnable[0].commentId = '100';
    runnable[1].status = 'done';
    runnable[1].action = 'already';
    runnable[1].assignee = { before: runnable[1].successor, after: runnable[1].successor };
    runnable[1].commentId = '101';
    runnable[2].status = 'skipped';
    runnable[2].action = 'changed';
    const c = executionCounts(exec);
    expect(c).toMatchObject({ reassigned: 1, already: 1, commented: 2, skipped: 1 });
    expect(c.pending).toBe(runnable.length - 3);
  });

  it('only treats the work item it created as the tracker, wherever that was moved', () => {
    const exec = { tracker: { status: 'done' as const, attempts: 1, project: PROJECT, summary: 'x', key: 'PHX-120', id: '10120' } };
    expect(isTrackerOf(exec, { key: 'PHX-120', id: '10120' })).toBe(true);
    expect(isTrackerOf(exec, { key: 'OPS-4', id: '10120' })).toBe(true);
    // The old key now belongs to another work item.
    expect(isTrackerOf(exec, { key: 'PHX-120', id: '99999' })).toBe(false);
    expect(isTrackerOf(exec, { key: 'PHX-5', id: '10005' })).toBe(false);
    expect(isTrackerOf(exec, { key: 'PHX-120' })).toBe(true);
    expect(isTrackerOf({ tracker: { status: 'failed', attempts: 1, project: PROJECT, summary: 'x' } }, { key: 'PHX-5', id: '10005' })).toBe(false);
  });

  it('says in the handover what it does not cover', () => {
    const limited: Pack = { ...pack, limits: { openWork: "Sam has about 212 open work items. Baton read 100 of them, the earliest due dates first; the rest aren't included." } };
    const content = contentFor(limited, emptyReview(), planItems(limited, emptyReview()));
    expect(content.notCovered).toContain('about 212');
    const exec = { ...execution(), ...content };
    expect(adfToText(trackerAdf(exec))).toContain('Not everything is here: Sam has about 212 open work items.');
    expect(storageToText(pageStorage(exec))).toContain('Sam has about 212 open work items.');
    expect(contentFor(pack, emptyReview(), planItems(pack, emptyReview()))).not.toHaveProperty('notCovered');
  });

  it('counts a work item as reassigned when Jira moved it, even if its comment then failed', () => {
    const exec = execution();
    const [t] = exec.items.filter((i) => i.action === 'reassign');
    t.status = 'failed';
    t.assignee = { before: ME, after: t.successor };
    t.error = 'Reassigned, but the comment failed: …';
    expect(executionCounts(exec)).toMatchObject({ reassigned: 1, commented: 0, failed: 1 });
  });
});

describe('choices for the run', () => {
  it('uses Task for the Handoff work item, else another standard type, never a sub-task or epic', () => {
    expect(pickTrackerType([{ id: '1', name: 'Epic', hierarchyLevel: 1 }, { id: '2', name: 'Story', hierarchyLevel: 0 }, { id: '3', name: 'Task', hierarchyLevel: 0 }])).toEqual({ id: '3', name: 'Task', hierarchyLevel: 0 });
    expect(pickTrackerType([{ id: '4', name: 'Sub-task', subtask: true, hierarchyLevel: -1 }, { id: '2', name: 'Bug', hierarchyLevel: 0 }])?.id).toBe('2');
    expect(pickTrackerType([{ id: '4', name: 'Sub-task', subtask: true, hierarchyLevel: -1 }])).toBeUndefined();
  });

  it('defaults to the project and space most of the work is in, if the user can use them', () => {
    const items = planItems(pack);
    const projects = [{ id: '1', key: 'OPS', name: 'Ops' }, { id: '2', key: 'PHX', name: 'Phoenix' }];
    expect(defaultProject(items, projects)?.key).toBe('PHX');
    expect(defaultProject(items, [projects[0]])?.key).toBe('OPS');
    const pages = [{ ...items[0], key: undefined, url: 'https://x.atlassian.net/wiki/spaces/DOCS/pages/1' }, { ...items[0], key: undefined, url: 'https://x.atlassian.net/wiki/spaces/PHX/pages/2/Title' }, { ...items[0], key: undefined, url: 'https://x.atlassian.net/wiki/spaces/PHX/pages/3' }];
    expect(defaultSpace(pages, [{ id: '7', key: 'DOCS', name: 'Docs' }, { id: '8', key: 'PHX', name: 'Phoenix' }])?.key).toBe('PHX');
    expect(defaultSpace([], [])).toBeUndefined();
  });

  it('takes the site origin only from https API urls', () => {
    expect(originOf('https://x.atlassian.net/rest/api/3/issue/10001')).toBe('https://x.atlassian.net');
    expect(originOf('http://x.atlassian.net/rest')).toBeUndefined();
    expect(originOf('not a url')).toBeUndefined();
  });
});

describe('content', () => {
  const exec = execution();
  exec.tracker = { ...exec.tracker, status: 'done', key: 'PHX-99', url: 'https://example.atlassian.net/browse/PHX-99' };
  exec.page = { ...exec.page, status: 'done', id: '1', url: 'https://example.atlassian.net/wiki/spaces/PHX/pages/1' };
  const phx5 = exec.items.find((t) => t.key === 'PHX-5')!;

  it('mentions the new owner, carries risks, verified quotes, links and the marker', () => {
    const adf = commentAdf(exec, phx5) as { type: string; content: Array<{ type: string; content?: Array<Record<string, unknown>> }> };
    expect(adf).toMatchObject({ type: 'doc', version: 1 });
    expect(adf.content[0].content![0]).toEqual({ type: 'mention', attrs: { id: phx5.successor!.accountId, text: `@${phx5.successor!.name}` } });
    const text = adfToText(adf);
    expect(text).toContain("you're taking over this work item from Sam Rivera (going on leave, last day Fri, Dec 18).");
    expect(text).toContain('We cap retries at three attempts');
    expect(text).toContain(markerText(refOf(id)));
    expect(text).toContain('PHX-99');
    expect(JSON.stringify(adf)).toContain('"href":"https://example.atlassian.net/wiki/spaces/PHX/pages/1"');
  });

  it('never writes empty text nodes or non-https links', () => {
    const bad = { ...exec, page: { ...exec.page, url: 'javascript:alert(1)' } };
    const json = JSON.stringify([commentAdf(bad, phx5), trackerAdf(bad, true)]);
    expect(json).not.toContain('javascript:');
    expect(json).not.toMatch(/"text":""/);
  });

  it('describes the handoff on the tracker, grouped by new owner, with results when final', () => {
    const t = adfToText(trackerAdf(exec));
    expect(t).toContain('Sam Rivera is going on leave, last day Fri, Dec 18. Sam reviewed this handoff in Baton.');
    expect(t).toContain('Who takes over what');
    expect(t).toContain('2 decisions Sam recorded are on the handover page');
    expect(t).not.toContain('Handed over on');
    expect(adfToText(trackerAdf({ ...exec, finishedAt: NOW.toISOString() }, true))).toContain('Handed over on Dec 14, 2026');
  });

  it('puts decisions on the tracker when there is no page', () => {
    const noPage = { ...exec, page: { ...exec.page, url: undefined, status: 'skipped' as const, note: 'Baton is not connected to Confluence.' } };
    const t = adfToText(trackerAdf(noPage));
    expect(t).toContain('Baton is not connected to Confluence.');
    expect(t).toContain('We will not retry hard declines');
  });

  it('escapes everything on the page and keeps the marker readable', () => {
    const html = pageStorage(exec);
    expect(html).toContain('We will not retry hard declines &lt;ever&gt; &amp; that is final');
    expect(html).not.toContain('<ever>');
    expect(storageToText(html)).toContain(markerText(exec.ref));
    expect(html).toContain('<table><tbody><tr><th>Item</th>');
    expect(esc(`"a'<b>&`)).toBe('&quot;a&#39;&lt;b&gt;&amp;');
  });
});

describe('links people open', () => {
  it('takes the site address from the base URL, never the API gateway', () => {
    expect(originOf('https://example.atlassian.net')).toBe('https://example.atlassian.net');
    expect(originOf('https://api.atlassian.com/ex/jira/abc/rest/api/3/issue/10001')).toBeUndefined();
  });

  it('tells an out-of-date comment from the same comment as Jira stored it', () => {
    const exec = execution();
    Object.assign(exec.tracker, { key: 'PHX-120', url: 'https://api.atlassian.com/browse/PHX-120' });
    const task = exec.items.find((i) => i.action === 'reassign')!;
    const stale = commentAdf(exec, task);
    exec.tracker.url = 'https://example.atlassian.net/browse/PHX-120';
    const fresh = commentAdf(exec, task);
    // Jira adds ids and attributes when it stores a document; that alone isn't a difference.
    const stored = JSON.parse(JSON.stringify(fresh).replace(/"attrs":\{"id"/g, '"attrs":{"localId":"x","accessLevel":"","id"'));
    expect(adfSignature(stale)).not.toBe(adfSignature(fresh));
    expect(adfSignature(stored)).toBe(adfSignature(fresh));
  });
});

describe('dates on the handover', () => {
  // 7:19 PM on Dec 19 in New York: seen on the site as "Dec 20".
  const evening = new Date('2026-12-20T00:19:45Z');
  const run = (timeZone?: string) => newExecution({ handoffId: 'h', by: ME, subject: ME, reason: 'leave', now: evening, ...(timeZone ? { timeZone } : {}), project: { id: '1', key: 'PHX', name: 'Phoenix' }, space: { id: '2', key: 'PHX', name: 'Phoenix' }, items: [], content: { decisions: [], risks: [], summary: [] } });

  it("use the reviewer's time zone", () => {
    const exec = run('America/New_York');
    expect(exec.page.title).toBe(`Handover: ${ME.name}, Dec 19, 2026`);
    expect(pageStorage(exec)).toContain('in Baton on Dec 19, 2026.');
  });

  it('fall back to UTC without one, or with one this runtime does not know', () => {
    expect(run().page.title).toContain('Dec 20, 2026');
    expect(run('Not/AZone').page.title).toContain('Dec 20, 2026');
  });
});

it('recognises the handover pages Baton makes, and nothing else', () => {
  const title = pageTitle(ME, NOW);
  expect(isHandoverTitle(title)).toBe(true);
  expect(isHandoverTitle(`${title} (2)`)).toBe(true);
  for (const t of ['Handover: how we do it', 'Runbook: payout reconciliation failures', 'Payments handover, Dec 20, 2026']) expect(isHandoverTitle(t)).toBe(false);
});
