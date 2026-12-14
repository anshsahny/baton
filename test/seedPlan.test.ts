import { describe, expect, it } from 'vitest';
import {
  adf,
  ariResourceId,
  buildIssueFields,
  chooseKey,
  dueDate,
  indexingProgress,
  mapBulkResult,
  newSeedState,
  nextStep,
  pickTeammates,
  pickTransition,
  resolveAssignee,
  resolveIssueTypes,
  seedProgress,
  creationPlan,
  creationWaves,
  spaceSafeToDelete,
  STEPS,
  linkRepair,
  type SeedFixture,
} from '../src/core/seedPlan';
import phoenix from '../src/seed/fixtures/phoenix.json';

const fixture = phoenix as SeedFixture;
const NOW = new Date('2026-12-14T15:00:00Z');

describe('phoenix fixture', () => {
  const ids = new Set(fixture.issues.map((i) => i.id));

  it('has the planned size', () => {
    // Four epics for the handoff story, plus one held only by a teammate for the bus-factor radar.
    expect(fixture.issues.filter((i) => i.type === 'Epic')).toHaveLength(5);
    expect(fixture.issues.filter((i) => i.type !== 'Epic')).toHaveLength(23);
    expect(fixture.comments).toHaveLength(25);
    expect(fixture.comments.filter((c) => c.decision)).toHaveLength(8);
    expect(fixture.pages).toHaveLength(8);
    expect(fixture.links.length).toBeGreaterThanOrEqual(5);
  });

  it('creates items in fixture order, so the demo keys stay put', () => {
    const { epics, rest } = creationPlan(fixture.issues);
    expect(epics.map((i) => i.id)).toEqual(['E1', 'E2', 'E3', 'E4']);
    // S1 is still PHX-5; E5 comes after S20 (PHX-25), its children after it.
    expect(rest[0].id).toBe('S1');
    expect(rest.findIndex((i) => i.id === 'E5') + epics.length + 1).toBe(25);
    const waves = creationWaves(rest);
    expect(waves.map((w) => w.length)).toEqual([21, 3]);
    expect(waves[1].every((i) => i.parent === 'E5')).toBe(true);
    expect(waves.flat()).toEqual(rest);
  });

  it('splits bulk calls only where a parent would be in the same call', () => {
    const at = (id: string, parent?: string) => ({ id, ...(parent ? { parent } : {}) });
    expect(creationWaves([at('a'), at('b', 'x'), at('c')]).map((w) => w.map((i) => i.id))).toEqual([['a', 'b', 'c']]);
    expect(creationWaves([at('e'), at('a', 'e'), at('f'), at('b', 'f'), at('c', 'e')]).map((w) => w.map((i) => i.id))).toEqual([['e'], ['a', 'f'], ['b', 'c']]);
    expect(creationWaves([])).toEqual([]);
  });

  it('references only issues that exist, with epics as parents', () => {
    const all = [...fixture.issues.map((i) => i.id), ...fixture.comments.map((c) => c.id), ...fixture.links.map((l) => l.id), ...fixture.pages.map((p) => p.id)];
    expect(new Set(all).size).toBe(all.length);
    for (const i of fixture.issues) {
      if (i.type === 'Epic') expect(i.parent).toBeUndefined();
      else expect(fixture.issues.find((p) => p.id === i.parent)?.type).toBe('Epic');
      expect(i.assignee).toMatch(/^(me|teammate:[0-2])$/);
    }
    for (const l of fixture.links) expect(ids.has(l.from) && ids.has(l.to)).toBe(true);
    for (const c of fixture.comments) expect(ids.has(c.issue)).toBe(true);
  });

  it('keeps each bulk request within the 50-issue limit and leaves most work with me', () => {
    expect(fixture.issues.length).toBeLessThanOrEqual(50);
    const mine = fixture.issues.filter((i) => i.assignee === 'me').length;
    expect(mine).toBeGreaterThan(fixture.issues.length / 2);
  });

  it('has page bodies in storage format without raw ampersands', () => {
    for (const p of fixture.pages) {
      expect(p.body.startsWith('<')).toBe(true);
      expect(p.body).not.toMatch(/&(?![a-z]+;|#\d+;)/);
    }
  });
});

describe('seed steps', () => {
  it('walks the steps in order and retries a failed step', () => {
    const s = newSeedState('me', true, NOW);
    expect(nextStep(s)).toBe('project');
    for (const step of STEPS.slice(0, 3)) s.steps[step.id] = { status: 'done' };
    expect(nextStep(s)).toBe('links');
    s.steps.links = { status: 'failed', detail: 'x' };
    expect(nextStep(s)).toBe('links');
    for (const step of STEPS) s.steps[step.id] = { status: step.id === 'space' ? 'skipped' : 'done' };
    expect(nextStep(s)).toBeNull();
  });

  it('picks a free key', () => {
    expect(chooseKey('PHX', new Set())).toBe('PHX');
    expect(chooseKey('PHX', new Set(['PHX', 'PHX2']))).toBe('PHX3');
    expect(chooseKey('ABCDEFGHIJ', new Set(['ABCDEFGHIJ']))).toBe('ABCDEFGHI2');
  });

  it('picks teammates deterministically and falls back to me', () => {
    const users = [
      { accountId: 'me', accountType: 'atlassian', displayName: 'Me', active: true },
      { accountId: 'b', accountType: 'atlassian', displayName: 'Zed', active: true },
      { accountId: 'a', accountType: 'atlassian', displayName: 'Ada', active: true },
      { accountId: 'bot', accountType: 'app', displayName: 'Automation', active: true },
      { accountId: 'gone', accountType: 'atlassian', displayName: 'Gone', active: false },
    ];
    const t = pickTeammates(users, 'me');
    expect(t.map((x) => x.accountId)).toEqual(['a', 'b']);
    expect(resolveAssignee('teammate:1', 'me', t)).toBe('b');
    expect(resolveAssignee('teammate:2', 'me', t)).toBe('me');
    expect(resolveAssignee('me', 'me', t)).toBe('me');
  });

  it('computes due dates in UTC days', () => {
    expect(dueDate(0, NOW)).toBe('2026-12-14');
    expect(dueDate(21, NOW)).toBe('2027-01-04');
  });

  it('builds ADF paragraphs', () => {
    expect(adf('One.\n\nTwo.')).toEqual({
      type: 'doc',
      version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'One.' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Two.' }] },
      ],
    });
  });
});

describe('issue creation', () => {
  const types = resolveIssueTypes([
    { id: '1', name: 'Epic', hierarchyLevel: 1 },
    { id: '2', name: 'Story' },
    { id: '3', name: 'Task' },
    { id: '5', name: 'Subtask', subtask: true },
  ]);

  it('maps fixture types onto the project, falling back to Task', () => {
    expect(types).toEqual({ Epic: '1', Story: '2', Task: '3', Bug: '3' });
  });

  it('sets optional fields only when the create screen has them, and fills unknown required text fields', () => {
    const story = fixture.issues.find((i) => i.id === 'S1')!;
    const full = buildIssueFields(story, {
      projectId: '100',
      issueTypeId: '2',
      me: 'me',
      teammates: [],
      created: { E1: { key: 'PHX-1' } },
      fields: [
        { fieldId: 'assignee' },
        { fieldId: 'parent' },
        { fieldId: 'priority', allowedValues: [{ name: 'High' }, { name: 'Low' }] },
        { fieldId: 'duedate' },
        { fieldId: 'labels' },
        { fieldId: 'customfield_10011', required: true, schema: { type: 'string' } },
        { fieldId: 'customfield_20000', required: true, hasDefaultValue: true, schema: { type: 'string' } },
      ],
      now: NOW,
      label: 'baton-demo',
    });
    expect(full).toMatchObject({
      project: { id: '100' },
      issuetype: { id: '2' },
      summary: story.summary,
      assignee: { accountId: 'me' },
      parent: { key: 'PHX-1' },
      priority: { name: 'High' },
      duedate: '2026-12-20',
      labels: ['baton-demo'],
      customfield_10011: story.summary,
    });
    expect(full.customfield_20000).toBeUndefined();

    const bare = buildIssueFields(story, { projectId: '100', issueTypeId: '2', me: 'me', teammates: [], created: {}, fields: [], now: NOW, label: 'baton-demo' });
    expect(Object.keys(bare).sort()).toEqual(['description', 'issuetype', 'project', 'summary']);
  });

  it('maps bulk results back to fixture ids, skipping failed elements', () => {
    const r = mapBulkResult(['S1', 'S2', 'S3'], {
      issues: [
        { id: '11', key: 'PHX-5' },
        { id: '13', key: 'PHX-6' },
      ],
      errors: [{ failedElementNumber: 1, elementErrors: { errors: { priority: 'Priority is invalid' } } }],
    });
    expect(r.created).toEqual({ S1: { id: '11', key: 'PHX-5' }, S3: { id: '13', key: 'PHX-6' } });
    expect(r.failed).toEqual([{ fixtureId: 'S2', message: 'priority: Priority is invalid' }]);
  });

  it('finds the transition into a status by name, then by category', () => {
    const transitions = [
      { id: '11', to: { name: 'To Do', statusCategory: { key: 'new' } } },
      { id: '21', to: { name: 'Doing', statusCategory: { key: 'indeterminate' } } },
      { id: '31', to: { name: 'Done', statusCategory: { key: 'done' } } },
    ];
    expect(pickTransition(transitions, 'Done')).toBe('31');
    expect(pickTransition(transitions, 'In Progress')).toBe('21');
    expect(pickTransition([], 'Done')).toBeNull();
  });
});

describe('progress, indexing and removal', () => {
  const state = newSeedState('me', true, NOW);
  state.issues = { E1: { id: '1', key: 'PHX-1' }, S1: { id: '2', key: 'PHX-2' } };
  state.pages = { P1: '900', P2: '901' };
  state.space = { id: '77', key: 'PHX', homepageId: '899' };

  it('counts what exists', () => {
    expect(seedProgress(state, fixture)).toEqual({ issues: [2, 28], links: [0, 6], comments: [0, 25], pages: [2, 8] });
  });

  it('reports which seeded items the graph has indexed, matching on ARI resource ids', () => {
    expect(ariResourceId('ari:cloud:jira:site-1:issue/66400')).toBe('66400');
    expect(ariResourceId('ari:cloud:confluence:site-1:page/4194305')).toBe('4194305');
    expect(ariResourceId('not-an-ari')).toBeNull();
    // Issue 2 and page 900 would collide on bare ids; the type prefix keeps them apart.
    const aris = ['ari:cloud:jira:site-1:issue/1', 'ari:cloud:confluence:site-1:page/901', 'ari:cloud:confluence:site-1:page/2', 'ari:cloud:jira:site-1:issue/900'];
    expect(indexingProgress(state, aris)).toEqual({ indexed: 2, total: 4, missing: ['PHX-2', 'page P1'] });
  });

  it('only deletes a space that holds nothing but Baton pages', () => {
    expect(spaceSafeToDelete(['899', '900', '901'], state)).toEqual({ safe: true, foreign: 0 });
    expect(spaceSafeToDelete(['899', '900', '555'], state)).toEqual({ safe: false, foreign: 1 });
  });
});

describe('linkRepair', () => {
  const blocks = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
  it('leaves a link that already reads "from blocks to"', () => {
    expect(linkRepair([{ id: '1', type: blocks, outwardIssue: { key: 'PHX-13' } }], 'Blocks', 'PHX-13')).toEqual({ deleteIds: [], create: false });
  });

  it('replaces a reversed link (recorded on the demo site: "to blocks from")', () => {
    expect(linkRepair([{ id: '7', type: blocks, inwardIssue: { key: 'PHX-13' } }], 'Blocks', 'PHX-13')).toEqual({ deleteIds: ['7'], create: true });
  });

  it('creates a missing link and ignores other types and issues', () => {
    const other = [
      { id: '2', type: { name: 'Relates' }, inwardIssue: { key: 'PHX-13' } },
      { id: '3', type: blocks, inwardIssue: { key: 'PHX-99' } },
    ];
    expect(linkRepair(other, 'Blocks', 'PHX-13')).toEqual({ deleteIds: [], create: true });
    expect(linkRepair(undefined, 'Blocks', 'PHX-13')).toEqual({ deleteIds: [], create: true });
  });
});
