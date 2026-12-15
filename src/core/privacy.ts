// Personal data Baton stores: how long it's kept, whose it is, and how a name is changed or erased.
// Pure: no Forge imports. src/privacy/sweep.ts runs the weekly job.
//
// Forge apps that store personal data report the accounts they hold every 7 days, and erase or refresh
// whatever Atlassian says has changed (https://developer.atlassian.com/platform/forge/user-privacy-guidelines/).

import type { Execution } from './execute';
import { accountIdOf, firstName, type Pack } from './handoff';
import { isAccountId } from './jiraParse';

/**
 * Days each kind of data is kept after it was last written. Forge storage deletes it within 48 hours of that,
 * and deletes everything when Baton is uninstalled.
 */
export const KEEP_DAYS = {
  /** Text of comments and pages, read to build a pack. Deleted as soon as the pack is built; this is the backstop. */
  gathered: 1,
  /** A scan in progress, and packs the Rovo agent read live. */
  cache: 1,
  /** A handoff that never ran: its pack and review. */
  draft: 90,
  radar: 90,
  /** A handoff that ran, with the audit of every change it made. */
  run: 365,
} as const;

/** Reports go out weekly. A deploy or a duplicate run in between must not send them again. */
export const REPORT_EVERY_MS = 6.5 * 24 * 60 * 60 * 1000;

/** Shown in place of the name of someone whose Atlassian account was closed. */
export const FORMER_USER = 'Former user';
/** Names Baton writes when it doesn't know one: never treated as somebody's name. */
const PLACEHOLDERS = new Set([FORMER_USER, 'Unknown user', 'You']);

const ID_KEYS = new Set(['accountId', 'createdBy', 'subjectId', 'authorId', 'ownerId', 'by', 'shadow']);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The account an object describes: `{ accountId, … }`, or a graph person `{ id: 'ari:cloud:identity::user/…' }`. */
function accountOf(o: Record<string, unknown>): string | undefined {
  if (typeof o.accountId === 'string') return o.accountId;
  return typeof o.id === 'string' && o.id.startsWith('ari:cloud:identity::user/') ? accountIdOf(o.id) : undefined;
}

/** Every account id in a stored value. */
export function accountIdsIn(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) accountIdsIn(v, out);
  else if (isObject(value)) {
    const self = accountOf(value);
    if (self && isAccountId(self)) out.add(self);
    for (const [k, v] of Object.entries(value)) {
      if (ID_KEYS.has(k) && typeof v === 'string') {
        if (isAccountId(v)) out.add(v);
      } else accountIdsIn(v, out);
    }
  }
  // Jira uses this for "nobody we know"; Atlassian asks apps never to report it.
  out.delete('unknown');
  return out;
}

const NAME_KEYS = ['name', 'displayName'] as const;

/** Names stored next to the given accounts, e.g. to find them again in sentences. */
function storedNames(value: unknown, ids: ReadonlyMap<string, string>, out: Map<string, string>): void {
  if (Array.isArray(value)) for (const v of value) storedNames(v, ids, out);
  else if (isObject(value)) {
    const add = (id: string | undefined, name: unknown) => {
      const next = id ? ids.get(id) : undefined;
      if (next !== undefined && typeof name === 'string' && name.trim().length > 1 && name !== next && !PLACEHOLDERS.has(name)) out.set(name, next);
    };
    for (const k of NAME_KEYS) add(accountOf(value), value[k]);
    if (typeof value.subjectId === 'string') add(value.subjectId, value.subjectName);
    for (const v of Object.values(value)) storedNames(v, ids, out);
  }
}

/** Whole names only, longest first, so "Ana Li" never matches in "Ana Lima". */
const namePattern = (names: Iterable<string>, flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...new Set(names)].sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, flags);

/**
 * The same value with each given account's name replaced (account id → new name), both where the name is
 * stored with the account and wherever the old full name appears in text. Quotes are left alone: they are
 * somebody's exact words, still in Jira or Confluence. Returns the value itself when nothing in it changes.
 */
export function renamePeople<T>(value: T, names: ReadonlyMap<string, string>): T {
  const old = new Map<string, string>();
  storedNames(value, names, old);
  if (!old.size) return value;
  const any = namePattern(old.keys(), 'gu');

  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return v.replace(any, (m) => old.get(m) ?? m);
    if (Array.isArray(v)) return v.map(walk);
    if (!isObject(v)) return v;
    const self = accountOf(v);
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => {
        // Someone else can have the same name: what's stored with an account is decided by the account.
        if (self && (NAME_KEYS as readonly string[]).includes(k) && typeof x === 'string') return [k, PLACEHOLDERS.has(x) ? x : (names.get(self) ?? x)];
        if (k === 'subjectName' && typeof v.subjectId === 'string' && typeof x === 'string') return [k, PLACEHOLDERS.has(x) ? x : (names.get(v.subjectId) ?? x)];
        return [k, k === 'quote' ? x : walk(x)];
      }),
    );
  };
  return walk(value) as T;
}

/**
 * Drops the AI's lines and the quotes that mention someone whose account was closed, by full or first name.
 * Everything else Baton writes uses full names, which `renamePeople` replaces. Run this first: it needs the
 * old names. Returns the value itself when nothing is dropped.
 */
export function dropMentions<T extends { pack?: Pack; exec?: Execution }>(stored: T, closed: ReadonlySet<string>): T {
  const old = new Map<string, string>();
  storedNames(stored, new Map([...closed].map((id) => [id, FORMER_USER])), old);
  if (!old.size) return stored;
  const any = namePattern([...old.keys()].flatMap((n) => [n, firstName(n)]), 'u');
  const clear = (...texts: Array<string | undefined>) => !texts.some((t) => t && any.test(t));
  const decisions = <D extends { decision: string; rationale?: string; quote: string }>(list: readonly D[]) => list.filter((d) => clear(d.decision, d.rationale, d.quote));
  const { pack, exec } = stored;
  const summary = pack?.ai?.summary;
  return {
    ...stored,
    ...(pack?.ai
      ? { pack: { ...pack, ai: { ...pack.ai, decisions: decisions(pack.ai.decisions), ...(summary ? { summary: { overview: summary.overview.filter((l) => clear(l.text)), risks: summary.risks.filter((l) => clear(l.text)) } } : {}) } } }
      : {}),
    ...(exec ? { exec: { ...exec, decisions: decisions(exec.decisions), summary: exec.summary.filter((l) => clear(l)) } } : {}),
  };
}

/**
 * Accounts already erased from a stored value: "Former user" is the only name left for them. They aren't
 * reported again (Atlassian watches for apps that keep asking about a closed account).
 */
function erasedIn(value: unknown, erased = new Set<string>(), named = new Set<string>()): { erased: Set<string>; named: Set<string> } {
  if (Array.isArray(value)) for (const v of value) erasedIn(v, erased, named);
  else if (isObject(value)) {
    const see = (id: string | undefined, name: unknown) => {
      if (id && typeof name === 'string') (name === FORMER_USER ? erased : named).add(id);
    };
    for (const k of NAME_KEYS) see(accountOf(value), value[k]);
    if (typeof value.subjectId === 'string') see(value.subjectId, value.subjectName);
    for (const v of Object.values(value)) erasedIn(v, erased, named);
  }
  return { erased, named };
}

/** Which accounts are stored, since when, and where. */
export class StoredPeople {
  private readonly byId = new Map<string, { since: string; places: Set<string> }>();

  /** `since`: when the names in `value` were read. The oldest copy counts, so no change after it is missed. */
  add(place: string, since: string, value: unknown): void {
    const { erased, named } = erasedIn(value);
    for (const id of accountIdsIn(value)) {
      if (erased.has(id) && !named.has(id)) continue;
      const e = this.byId.get(id);
      if (!e) this.byId.set(id, { since, places: new Set([place]) });
      else {
        e.places.add(place);
        if (since < e.since) e.since = since;
      }
    }
  }

  get size(): number {
    return this.byId.size;
  }

  report(): Array<{ accountId: string; updatedAt: string }> {
    return [...this.byId].map(([accountId, e]) => ({ accountId, updatedAt: e.since }));
  }

  /** Places that mention any of these accounts. */
  placesOf(ids: Iterable<string>): Set<string> {
    const out = new Set<string>();
    for (const id of ids) for (const p of this.byId.get(id)?.places ?? []) out.add(p);
    return out;
  }
}
