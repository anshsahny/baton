// Per-type GraphQL selections for curated-query union members, and how each maps onto a
// ContextItem. Pure data + helpers.
//
// Every curated node is a union. Selecting the same field name on two members with different
// types fails validation (FieldsConflict, Phase 0), so every field is aliased with a per-type
// prefix: `... on JiraWorkItem { wi_key: key }`. The normaliser reads fields back by that prefix.
// Field lists come from the recorded schema (test/fixtures/twg-schema.json), and
// test/schemaValidation.test.ts validates every selection against it.

import type { ContextItemType } from './types';

/** ContextItem fields a graph field can fill. Person fields expect a `{ id name }` selection; person lists (`reviewers`, `attendees`) a list of `{ user { id name } }`. */
export type MappedField = 'title' | 'key' | 'url' | 'status' | 'createdAt' | 'updatedAt' | 'dueAt' | 'resolvedAt' | 'assignee' | 'reporter' | 'owner' | 'author' | 'reviewers' | 'attendees';

export interface TypeSelection {
  /** Alias prefix, unique per type. */
  prefix: string;
  itemType: ContextItemType;
  /** Top-level fields, optionally with a sub-selection: `status { name }`. */
  fields: string[];
  /** Graph types read through nested fields (they need scopes too). */
  nestedTypes: string[];
  /** ContextItem field → graph field name; `video.url` reads a nested value. */
  map: Partial<Record<MappedField, string>>;
  /** Title when the mapped title field is empty. */
  fallbackTitle?: string;
}

const PERSON = '{ id name }';
const USER = ['AtlassianUser'];

export const SELECTIONS: Readonly<Record<string, TypeSelection>> = {
  JiraWorkItem: {
    prefix: 'wi',
    itemType: 'workItem',
    fields: ['id', 'key', 'summary', 'webUrl', 'createdAt', 'startedAt', 'dueAt', 'resolvedAt', 'status { name }', `assignee ${PERSON}`, `reporter ${PERSON}`],
    nestedTypes: ['JiraWorkItemStatus', ...USER],
    map: { title: 'summary', key: 'key', url: 'webUrl', status: 'status', createdAt: 'createdAt', dueAt: 'dueAt', resolvedAt: 'resolvedAt', assignee: 'assignee', reporter: 'reporter' },
  },
  ConfluencePage: {
    prefix: 'pg',
    itemType: 'page',
    fields: ['id', 'pageId', 'title', 'webUrl', 'createdAt', 'lastUpdatedAt', 'status', `author ${PERSON}`, `lastEditor ${PERSON}`, `owner ${PERSON}`],
    nestedTypes: USER,
    map: { title: 'title', url: 'webUrl', status: 'status', createdAt: 'createdAt', updatedAt: 'lastUpdatedAt', author: 'author', owner: 'owner' },
  },
  // No URL field on blog posts in the schema.
  ConfluenceBlogPost: {
    prefix: 'bp',
    itemType: 'blogPost',
    fields: ['id', 'title', 'createdAt', 'lastUpdatedAt', 'status', `author ${PERSON}`, `owner ${PERSON}`],
    nestedTypes: USER,
    map: { title: 'title', status: 'status', createdAt: 'createdAt', updatedAt: 'lastUpdatedAt', author: 'author', owner: 'owner' },
  },
  AtlassianTeam: {
    prefix: 'tm',
    itemType: 'team',
    fields: ['id', 'displayName', 'profileUrl'],
    nestedTypes: [],
    map: { title: 'displayName', url: 'profileUrl' },
  },
  AtlassianUser: {
    prefix: 'us',
    itemType: 'user',
    fields: ['id', 'accountId', 'name'],
    nestedTypes: [],
    map: { title: 'name' },
  },
  AtlassianGoal: {
    prefix: 'gl',
    itemType: 'goal',
    fields: ['id', 'name', 'key', 'url', 'createdAt', 'updatedAt', 'dueDateEndedAt', 'archived', `owner ${PERSON}`],
    nestedTypes: USER,
    map: { title: 'name', key: 'key', url: 'url', createdAt: 'createdAt', updatedAt: 'updatedAt', dueAt: 'dueDateEndedAt', owner: 'owner' },
  },
  AtlassianProject: {
    prefix: 'pj',
    itemType: 'project',
    fields: ['id', 'name', 'key', 'url', 'state', 'createdAt', 'lastUpdatedAt', 'dueDateEndedAt', 'archived', `owner ${PERSON}`],
    nestedTypes: USER,
    map: { title: 'name', key: 'key', url: 'url', status: 'state', createdAt: 'createdAt', updatedAt: 'lastUpdatedAt', dueAt: 'dueDateEndedAt', owner: 'owner' },
  },
  ExternalPullRequest: {
    prefix: 'pr',
    itemType: 'pullRequest',
    fields: ['id', 'title', 'displayId', 'url', 'status', 'createdAt', 'lastUpdatedAt', `author ${PERSON}`, `reviewers { approvalStatus user ${PERSON} }`],
    nestedTypes: USER,
    map: { title: 'title', key: 'displayId', url: 'url', status: 'status', createdAt: 'createdAt', updatedAt: 'lastUpdatedAt', author: 'author', reviewers: 'reviewers' },
  },
  LoomVideo: {
    prefix: 'lv',
    itemType: 'video',
    fields: ['id', 'name', 'url', 'createdAt', 'updatedAt', `owner ${PERSON}`],
    nestedTypes: USER,
    map: { title: 'name', url: 'url', createdAt: 'createdAt', updatedAt: 'updatedAt', owner: 'owner' },
  },
  // Events: createdAt holds the start time.
  LoomMeeting: {
    prefix: 'lm',
    itemType: 'meeting',
    fields: ['id', 'title', 'startsAt', 'endsAt', `recorder ${PERSON}`, 'video { url }'],
    nestedTypes: [...USER, 'LoomVideo'],
    map: { title: 'title', url: 'video.url', createdAt: 'startsAt', author: 'recorder' },
  },
  ExternalCalendarEvent: {
    prefix: 'ce',
    itemType: 'calendarEvent',
    fields: ['id', 'displayName', 'url', 'eventType', 'startedAt', 'completedAt', 'lastUpdatedAt', `creator ${PERSON}`, `attendees { rsvpStatus user ${PERSON} }`],
    nestedTypes: USER,
    map: { title: 'displayName', url: 'url', status: 'eventType', createdAt: 'startedAt', updatedAt: 'lastUpdatedAt', author: 'creator', attendees: 'attendees' },
  },
  // Comment text is left out until the decisions phase needs it.
  JiraWorkItemComment: {
    prefix: 'jc',
    itemType: 'comment',
    fields: ['id', 'webUrl', 'createdAt', 'updatedAt', `author ${PERSON}`],
    nestedTypes: USER,
    map: { url: 'webUrl', createdAt: 'createdAt', updatedAt: 'updatedAt', author: 'author' },
    fallbackTitle: 'Work item comment',
  },
};

/** `status { name }` → `status`. */
export function fieldName(field: string): string {
  return field.split(/[\s{(]/, 1)[0];
}

/** `p_a: a p_b: b { x }` for a type, or '' for a type we have no selection for. */
export function aliasedFields(typeName: string): string {
  const sel = SELECTIONS[typeName];
  if (!sel) return '';
  return sel.fields.map((f) => `${sel.prefix}_${fieldName(f)}: ${f}`).join(' ');
}

/** `... on T { p_a: a p_b: b { x } }`, or '' for a type we have no selection for yet. */
export function inlineFragment(typeName: string): string {
  const body = aliasedFields(typeName);
  return body ? `... on ${typeName} { ${body} }` : '';
}
