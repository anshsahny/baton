// Turns aliased curated-query nodes into ContextItems and merges duplicates. Pure: no Forge imports.

import { SELECTIONS, type MappedField } from './selections';
import type { ContextItem, PersonRef, Relationship } from './types';

export interface RawNode {
  __typename?: string;
  [field: string]: unknown;
}

export interface QueryNodes {
  queryId: string;
  relationship: Relationship;
  nodes: RawNode[];
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

function person(v: unknown): PersonRef | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const id = str((v as { id?: unknown }).id);
  if (!id) return undefined;
  const name = (v as { name?: unknown }).name;
  return { id, name: typeof name === 'string' ? name : null };
}

function statusText(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && v !== null) return str((v as { name?: unknown }).name);
  return undefined;
}

const PERSON_FIELDS = new Set<MappedField>(['assignee', 'reporter', 'owner', 'author']);
const PERSON_LIST_FIELDS: MappedField[] = ['reviewers', 'attendees'];

/** `[{ user: { id, name } }]` → PersonRef[]; entries without a user are dropped. */
function personList(v: unknown): PersonRef[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const people = v.map((e) => person(typeof e === 'object' && e !== null ? (e as { user?: unknown }).user : undefined)).filter((p): p is PersonRef => Boolean(p));
  return people.length ? people : undefined;
}
const TEXT_FIELDS: MappedField[] = ['key', 'url', 'status', 'createdAt', 'updatedAt', 'dueAt', 'resolvedAt'];

/** Returns null for nodes we can't identify (no selection for the type, or no id). */
export function normaliseNode(node: RawNode, queryId: string, relationship: Relationship): ContextItem | null {
  const graphType = node.__typename;
  if (!graphType) return null;
  const sel = SELECTIONS[graphType];
  if (!sel) return null;
  // `video.url` → node.lm_video?.url
  const read = (path: string): unknown => {
    const [head, ...rest] = path.split('.');
    let v: unknown = node[`${sel.prefix}_${head}`];
    for (const part of rest) v = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[part] : undefined;
    return v;
  };
  const id = str(read('id'));
  if (!id) return null;

  const item: ContextItem = { id, type: sel.itemType, graphType, title: '', relationships: [relationship], sources: [queryId] };
  for (const field of TEXT_FIELDS) {
    const path = sel.map[field];
    if (path) (item as unknown as Record<string, unknown>)[field] = field === 'status' ? statusText(read(path)) : str(read(path));
  }
  for (const field of PERSON_FIELDS) {
    const path = sel.map[field];
    if (path) (item as unknown as Record<string, unknown>)[field] = person(read(path));
  }
  for (const field of PERSON_LIST_FIELDS) {
    const path = sel.map[field];
    if (path) (item as unknown as Record<string, unknown>)[field] = personList(read(path));
  }
  item.title = (sel.map.title && str(read(sel.map.title))) || sel.fallbackTitle || item.key || id;

  // Drop undefined fields so results stay compact and stable for snapshots.
  for (const k of Object.keys(item) as Array<keyof ContextItem>) if (item[k] === undefined) delete item[k];
  return item;
}

/** Nodes the subject created: the author of a page or post, the reporter of a work item. */
export function createdBy<T extends RawNode>(nodes: readonly T[], subjectId: string): T[] {
  return nodes.filter((node) => {
    const item = normaliseNode(node, '', 'creator');
    return (item?.author ?? item?.reporter)?.id === subjectId;
  });
}

function mergeInto(target: ContextItem, extra: ContextItem): void {
  for (const r of extra.relationships) if (!target.relationships.includes(r)) target.relationships.push(r);
  for (const s of extra.sources) if (!target.sources.includes(s)) target.sources.push(s);
  for (const [k, v] of Object.entries(extra) as Array<[keyof ContextItem, unknown]>) {
    if (k === 'relationships' || k === 'sources') continue;
    if (target[k] === undefined && v !== undefined) (target as unknown as Record<string, unknown>)[k] = v;
  }
}

export interface NormaliseOutcome {
  items: ContextItem[];
  /** Nodes we couldn't turn into items, by graph type (no selection yet, or no id). */
  skipped: Record<string, number>;
}

/** Normalises every query's nodes and merges items that share an id, keeping first-seen order. */
export function normaliseAll(results: readonly QueryNodes[]): NormaliseOutcome {
  const byId = new Map<string, ContextItem>();
  const skipped: Record<string, number> = {};
  for (const r of results) {
    for (const node of r.nodes) {
      const item = normaliseNode(node, r.queryId, r.relationship);
      if (!item) {
        const t = node?.__typename ?? 'unknown';
        skipped[t] = (skipped[t] ?? 0) + 1;
        continue;
      }
      const existing = byId.get(item.id);
      if (existing) mergeInto(existing, item);
      else byId.set(item.id, item);
    }
  }
  return { items: [...byId.values()], skipped };
}
