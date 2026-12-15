import { describe, expect, it } from 'vitest';
import { attachLinkAssignees, childrenJql, commenters, isAccountId, jiraPerson, keysJql, openWorkJql, parseLinks, parsePeer, parseWork } from '../src/core/jiraParse';

const status = (name: string, key: string) => ({ name, statusCategory: { key } });
const blocks = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };

const issue = {
  id: '10005',
  key: 'PHX-5',
  fields: {
    summary: 'Retry soft-declined card payments',
    status: status('In Progress', 'indeterminate'),
    priority: { name: 'High' },
    duedate: '2026-12-20',
    issuetype: { name: 'Story', hierarchyLevel: 0 },
    parent: { key: 'PHX-1', fields: { summary: 'Card payment retries' } },
    assignee: { accountId: 'acc-me', displayName: 'Sam Rivera' },
    reporter: { accountId: 'acc-ada', displayName: 'Ada Stone' },
    issuelinks: [
      { type: blocks, outwardIssue: { key: 'PHX-13', fields: { summary: 'Alert finance', status: status('To Do', 'new') } } },
      { type: blocks, inwardIssue: { key: 'PHX-7', fields: { summary: 'Retries fire twice', status: status('Done', 'done') } } },
      { type: { name: 'Relates', inward: 'relates to', outward: 'relates to' }, outwardIssue: { key: 'PHX-9', fields: {} } },
      { type: blocks },
    ],
    comment: {
      comments: [{ author: { accountId: 'acc-me', displayName: 'Sam Rivera' } }, { author: { accountId: 'acc-cassi', displayName: 'Cassi Moreau' } }, { author: { accountId: 'acc-cassi', displayName: 'Cassi Moreau' } }, { author: null }],
    },
  },
};

describe('parseWork', () => {
  it('reads the fields a handoff needs', () => {
    const w = parseWork(issue);
    expect(w).toMatchObject({
      key: 'PHX-5',
      issueType: 'Story',
      isEpic: false,
      statusName: 'In Progress',
      statusCategory: 'indeterminate',
      priority: 'High',
      dueDate: '2026-12-20',
      parent: { key: 'PHX-1', summary: 'Card payment retries' },
      assignee: { accountId: 'acc-me', name: 'Sam Rivera' },
      reporter: { accountId: 'acc-ada', name: 'Ada Stone' },
    });
    expect(w.commenters).toEqual([
      { accountId: 'acc-me', name: 'Sam Rivera', count: 1 },
      { accountId: 'acc-cassi', name: 'Cassi Moreau', count: 2 },
    ]);
  });

  it('reads link direction from the issue\'s side', () => {
    expect(parseLinks(issue.fields.issuelinks)).toEqual([
      { type: 'Blocks', direction: 'blocks', key: 'PHX-13', summary: 'Alert finance', statusName: 'To Do', statusCategory: 'new' },
      { type: 'Blocks', direction: 'blockedBy', key: 'PHX-7', summary: 'Retries fire twice', statusName: 'Done', statusCategory: 'done' },
      { type: 'Relates', direction: 'relates', key: 'PHX-9', statusCategory: 'new' },
    ]);
  });

  it('copes with missing fields and recognises epics', () => {
    const w = parseWork({ id: '1', key: 'PHX-1', fields: { issuetype: { name: 'Initiative', hierarchyLevel: 1 } } });
    expect(w).toMatchObject({ summary: 'PHX-1', isEpic: true, statusName: 'Unknown', statusCategory: 'new', links: [], commenters: [] });
    expect(w.assignee).toBeUndefined();
    expect(commenters(undefined)).toEqual([]);
  });

  it('fills in linked items\' assignees from a lookup', () => {
    const w = parseWork(issue);
    const other = parseWork({ id: '13', key: 'PHX-13', fields: { summary: 'Alert finance', status: status('In Progress', 'indeterminate'), assignee: { accountId: 'acc-ada', displayName: 'Ada Stone' } } });
    attachLinkAssignees([w], new Map([['PHX-13', other]]));
    expect(w.links[0]).toMatchObject({ key: 'PHX-13', assignee: { accountId: 'acc-ada' }, statusCategory: 'indeterminate', statusName: 'In Progress' });
    expect(w.links[1].assignee).toBeUndefined();
  });

  it('reads epic children', () => {
    expect(parsePeer({ key: 'PHX-8', fields: { parent: { key: 'PHX-1' }, status: status('To Do', 'new'), assignee: { accountId: 'acc-c', displayName: 'C' } } })).toEqual({ key: 'PHX-8', parentKey: 'PHX-1', assignee: { accountId: 'acc-c', name: 'C' }, statusCategory: 'new' });
    expect(parsePeer({ key: 'PHX-8', fields: {} })).toBeNull();
  });
});

describe('JQL', () => {
  it('only lets real keys and account ids into JQL', () => {
    expect(keysJql(['PHX-1', 'phx-2', 'PHX-3") OR (1=1', 'AB_C-12'])).toBe('key in (PHX-1, AB_C-12)');
    expect(childrenJql(['PHX-1'])).toBe('parent in (PHX-1) AND statusCategory != Done');
    expect(isAccountId('712020:0e3c-aa_b')).toBe(true);
    expect(isAccountId('x" OR assignee is EMPTY')).toBe(false);
    expect(openWorkJql('acc-1')).toBe('assignee = "acc-1" AND statusCategory != Done ORDER BY duedate ASC, priority DESC');
  });
});

it('marks app accounts, and only those', () => {
  expect(jiraPerson({ accountId: 'a', displayName: 'Deploy Bot', accountType: 'app' })).toEqual({ accountId: 'a', name: 'Deploy Bot', app: true });
  expect(jiraPerson({ accountId: 'b', displayName: 'Ada Stone', accountType: 'atlassian' })).toEqual({ accountId: 'b', name: 'Ada Stone' });
});
