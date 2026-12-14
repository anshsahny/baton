// Bus-factor radar (Phase 7): what only one person holds in a Jira project and a Confluence space,
// ranked by how much it would hurt if they were away. Pure: no Forge imports. src/radar/scan.ts reads
// Jira, Confluence and Teamwork Graph as the signed-in user; this decides what to flag and why.
//
// Who holds what:
// - An open epic: everyone assigned to its work items, in any status. "Only one person" when that is a
//   single person; "mostly one person" when one person has at least 3 in 4 of them (4 or more items).
// - A page: everyone who edited it, plus its owner. Only single-holder pages are flagged: neither the
//   graph nor page history says how much each person wrote.
// - Shadow tasks (label `baton-shadow`): an open one is a plan, not knowledge, so it doesn't count; a
//   done one makes its assignee a holder of what it shadowed.

import { bullets, doc, em, link, ordered, para, strong, text, type Node } from './adf';
import { formatDay } from './execute';
import { firstName, type Person, type StatusCategory } from './handoff';

export const SHADOW_LABEL = 'baton-shadow';
export const SHADOW_PROPERTY = 'baton-shadow';
export const MOSTLY_SHARE = 0.75;
export const MOSTLY_MIN_ITEMS = 4;
/** Read limits, so a scan stays a few short calls on big projects. */
export const MAX_EPICS = 40;
export const MAX_CHILDREN = 600;
export const MAX_PAGES = 40;

export type RadarStepId = 'work' | 'pages' | 'people';
export const RADAR_STEPS: ReadonlyArray<{ id: RadarStepId; label: string }> = [
  { id: 'work', label: 'Epics and their work items (Jira)' },
  { id: 'pages', label: 'Who edited each page (Teamwork Graph, Confluence)' },
  { id: 'people', label: 'People and ranking' },
];

export interface RadarPlace {
  id: string;
  key: string;
  name: string;
}

export interface RadarLink {
  key: string;
  direction: 'blocks' | 'blockedBy' | 'relates';
  category: StatusCategory;
}

export interface RadarWork {
  id: string;
  key: string;
  summary: string;
  epic: boolean;
  parentKey?: string;
  status: string;
  category: StatusCategory;
  assignee?: Person;
  priority?: string;
  due?: string;
  updated?: string;
  /** Labelled `baton-shadow`. */
  shadow?: boolean;
  links: RadarLink[];
}

export interface RadarPage {
  id: string;
  title: string;
  url?: string;
  version?: number;
  updated?: string;
  ownerId?: string;
  /** Everyone who edited it. Undefined: not checked; empty: couldn't be told. */
  editors?: string[];
  source?: 'graph' | 'history';
}

export interface ShadowTask {
  key: string;
  /** The flag it shadows: `epic:<key>` or `page:<id>`. */
  target: string;
  assignee?: Person;
  status: string;
  category: StatusCategory;
  created?: string;
}

export interface PersonInfo {
  name: string;
  active?: boolean;
  app?: boolean;
}

export interface RadarInput {
  project: RadarPlace;
  space: RadarPlace | null;
  siteUrl?: string;
  work: RadarWork[];
  pages: RadarPage[];
  shadows: ShadowTask[];
  people: Record<string, PersonInfo>;
  gaps: string[];
}

export type FlagKind = 'epic' | 'page';
export type Exposure = 'single' | 'mostly';
export type Level = 'high' | 'medium' | 'low';

export interface OpenItem {
  key: string;
  summary: string;
  status: string;
  due?: string;
  url?: string;
}

export interface ShadowCandidate {
  person: Person;
  score: number;
  reasons: string[];
}

export interface FlagShadow {
  key: string;
  url?: string;
  assignee?: Person;
  status: string;
  done: boolean;
}

export interface RadarFlag {
  /** `epic:<key>` or `page:<id>`; shadow tasks point back at it. */
  id: string;
  kind: FlagKind;
  title: string;
  key?: string;
  url?: string;
  holder: Person;
  holderActive: boolean;
  exposure: Exposure;
  /** Epics: the holder's work items out of all assigned ones. Pages: 1 of 1. */
  held: number;
  total: number;
  level: Level;
  score: number;
  reasons: string[];
  /** Epics: open work items, in progress first (at most 8). */
  open: OpenItem[];
  /** Pages: the open epic the title is about, if one clearly is. */
  related?: { key: string; title: string; url?: string };
  /** Pages: how many versions it has. */
  version?: number;
  candidates: ShadowCandidate[];
  shadow?: FlagShadow;
}

export interface RadarPersonRow {
  person: Person;
  active: boolean;
  single: number;
  mostly: number;
  high: number;
}

export interface Radar {
  version: 1;
  scannedAt: string;
  project: RadarPlace;
  space: RadarPlace | null;
  siteUrl?: string;
  checked: {
    epics: number;
    items: number;
    pages: number;
    pagesUnknown: number;
  };
  flags: RadarFlag[];
  people: RadarPersonRow[];
  gaps: string[];
}

// ---- Small helpers ----

const DAY = 86_400_000;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Only Jo Park has worked on it · 3 work items", "Mostly Morgan Lee · 4 of 5 work items". */
export function exposureText(f: RadarFlag): string {
  if (f.kind === 'page') return `Only ${f.holder.name} has edited it${f.version && f.version > 1 ? ` (${plural(f.version, 'version')})` : ''}`;
  return f.exposure === 'single' ? `Only ${f.holder.name} has worked on it · ${plural(f.total, 'work item')}` : `Mostly ${f.holder.name} · ${f.held} of ${f.total} work items`;
}
const startOfDay = (now: Date) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

/** Whole days from today to a YYYY-MM-DD date (negative when past). */
export function daysUntil(day: string | undefined, now: Date): number | undefined {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  return Math.round((Date.parse(`${day}T00:00:00Z`) - startOfDay(now)) / DAY);
}

/** Whole days since a timestamp. */
export function daysSince(iso: string | undefined, now: Date): number | undefined {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? undefined : Math.max(0, Math.floor((now.getTime() - t) / DAY));
}

export const ago = (days: number) => (days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);

const HIGH_PRIORITY = /^(highest|high|critical|blocker|urgent)$/i;
export const isHighPriority = (p: string | undefined) => Boolean(p && HIGH_PRIORITY.test(p));

const LEVELS: Record<FlagKind, { high: number; medium: number }> = {
  epic: { high: 7, medium: 4 },
  page: { high: 5, medium: 3 },
};
const levelOf = (kind: FlagKind, score: number): Level => (score >= LEVELS[kind].high ? 'high' : score >= LEVELS[kind].medium ? 'medium' : 'low');
const LEVEL_RANK: Record<Level, number> = { high: 0, medium: 1, low: 2 };

/** What kind of knowledge a page holds, from its title: the first match wins. */
const PAGE_TOPICS: ReadonlyArray<{
  re: RegExp;
  label: string;
  points: number;
}> = [
  { re: /\brun ?books?\b/i, label: 'Runbook', points: 4 },
  { re: /\bon[- ]?call\b/i, label: 'On-call guide', points: 4 },
  {
    re: /\b(incident|post[- ]?mortem|outage)s?\b/i,
    label: 'Incident review',
    points: 4,
  },
  { re: /\bplaybooks?\b/i, label: 'Playbook', points: 4 },
  { re: /\b(adr|rfc|decisions?)\b/i, label: 'Records decisions', points: 2 },
  {
    re: /\b(onboarding|how[- ]to|getting started)\b/i,
    label: 'Onboarding',
    points: 1,
  },
];

export function pageTopic(title: string): { label: string; points: number } | undefined {
  const t = PAGE_TOPICS.find((x) => x.re.test(title));
  return t ? { label: t.label, points: t.points } : undefined;
}

const STOP = new Set([
  'with',
  'from',
  'that',
  'this',
  'when',
  'what',
  'into',
  'over',
  'under',
  'after',
  'before',
  'their',
  'there',
  'about',
  'page',
  'team',
  'more',
  'less',
  'every',
  'each',
  'than',
  'then',
  'them',
  'have',
  'will',
  'should',
  'could',
  'would',
  'your',
  'other',
  'only',
  'also',
  'just',
  'some',
  'such',
  'does',
  'done',
  'week',
  'days',
  'make',
  'need',
  'used',
]);

/** Words that say what something is about: lower case, rough singular, 4+ letters, no filler. */
export function topicTokens(s: string): Set<string> {
  const out = new Set<string>();
  for (const raw of s.toLowerCase().match(/[a-z][a-z0-9]+/g) ?? []) {
    let w = raw;
    if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
    else if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
    if (w.length >= 4 && !STOP.has(w)) out.add(w);
  }
  return out;
}

/**
 * The epic a page's title is about: at least two telling words in common with the epic or its work
 * items. Words found in more than half the epics (a product name, say) don't count.
 */
export function relatedEpic<T extends { key: string; text: string }>(title: string, epics: readonly T[]): T | undefined {
  const words = topicTokens(title);
  const sets = epics.map((e) => topicTokens(e.text));
  const telling = [...words].filter((w) => epics.length < 3 || sets.filter((s) => s.has(w)).length <= epics.length / 2);
  let best: T | undefined;
  let bestCount = 1;
  epics.forEach((e, i) => {
    const n = telling.filter((w) => sets[i].has(w)).length;
    if (n > bestCount) {
      best = e;
      bestCount = n;
    }
  });
  return best;
}

function dueReason(items: ReadonlyArray<{ key: string; due?: string }>, now: Date): { reason: string; points: number } | undefined {
  let soonest: { key: string; days: number } | undefined;
  for (const i of items) {
    const d = daysUntil(i.due, now);
    if (d !== undefined && (!soonest || d < soonest.days)) soonest = { key: i.key, days: d };
  }
  if (!soonest) return undefined;
  if (soonest.days < 0) return { reason: `Overdue: ${soonest.key}`, points: 3 };
  if (soonest.days > 14) return undefined;
  const when = soonest.days === 0 ? 'Due today' : soonest.days === 1 ? 'Due tomorrow' : `Due in ${soonest.days} days`;
  return { reason: `${when}: ${soonest.key}`, points: 2 };
}

// ---- The radar ----

interface Ctx {
  input: RadarInput;
  now: Date;
  byKey: Map<string, RadarWork>;
  /** Epic key → its work items, shadow tasks left out. */
  children: Map<string, RadarWork[]>;
  /** Account id → work items assigned to them, shadow tasks left out. */
  assigned: Map<string, RadarWork[]>;
  /** Account id → ids of the pages they edited. */
  edited: Map<string, string[]>;
  doneShadows: Map<string, string[]>;
  /** Account id → how many flags they hold. A shadow shouldn't be someone who is already a risk. */
  holds: Map<string, number>;
}

const browse = (input: RadarInput, key: string) => (input.siteUrl ? `${input.siteUrl}/browse/${key}` : undefined);

function personOf(ctx: Ctx, accountId: string, fallback?: string): Person {
  return {
    accountId,
    name: ctx.input.people[accountId]?.name ?? fallback ?? 'Unknown user',
  };
}
const isApp = (ctx: Ctx, id: string) => ctx.input.people[id]?.app === true;
const isActive = (ctx: Ctx, id: string) => ctx.input.people[id]?.active !== false;

function context(input: RadarInput, now: Date): Ctx {
  const byKey = new Map(input.work.map((w) => [w.key, w]));
  const children = new Map<string, RadarWork[]>();
  const assigned = new Map<string, RadarWork[]>();
  for (const w of input.work) {
    if (w.shadow || w.epic) continue;
    if (w.parentKey) children.set(w.parentKey, [...(children.get(w.parentKey) ?? []), w]);
    if (w.assignee) assigned.set(w.assignee.accountId, [...(assigned.get(w.assignee.accountId) ?? []), w]);
  }
  const edited = new Map<string, string[]>();
  for (const p of input.pages) for (const id of new Set(p.editors ?? [])) edited.set(id, [...(edited.get(id) ?? []), p.id]);
  const doneShadows = new Map<string, string[]>();
  for (const s of input.shadows) {
    if (s.category === 'done' && s.assignee) doneShadows.set(s.target, [...(doneShadows.get(s.target) ?? []), s.assignee.accountId]);
  }
  return {
    input,
    now,
    byKey,
    children,
    assigned,
    edited,
    doneShadows,
    holds: new Map(),
  };
}

function shadowFor(ctx: Ctx, target: string): FlagShadow | undefined {
  const all = ctx.input.shadows.filter((s) => s.target === target);
  const s = all.find((x) => x.category !== 'done') ?? all[0];
  if (!s) return undefined;
  return {
    key: s.key,
    ...(browse(ctx.input, s.key) ? { url: browse(ctx.input, s.key) } : {}),
    ...(s.assignee ? { assignee: s.assignee } : {}),
    status: s.status,
    done: s.category === 'done',
  };
}

function epicFlags(ctx: Ctx): RadarFlag[] {
  const flags: RadarFlag[] = [];
  const epics = ctx.input.work.filter((w) => w.epic && w.category !== 'done');
  for (const e of epics) {
    const kids = ctx.children.get(e.key) ?? [];
    const counts = new Map<string, number>();
    const names = new Map<string, string>();
    for (const k of kids) {
      if (!k.assignee || isApp(ctx, k.assignee.accountId)) continue;
      counts.set(k.assignee.accountId, (counts.get(k.assignee.accountId) ?? 0) + 1);
      names.set(k.assignee.accountId, k.assignee.name);
    }
    for (const id of ctx.doneShadows.get(`epic:${e.key}`) ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    if (!total) continue;
    const [topId, held] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const exposure: Exposure | null = counts.size === 1 ? 'single' : held / total >= MOSTLY_SHARE && total >= MOSTLY_MIN_ITEMS ? 'mostly' : null;
    const open = kids.filter((k) => k.category !== 'done');
    if (!exposure || !open.length) continue;

    const holder = personOf(ctx, topId, names.get(topId));
    const reasons: string[] = [];
    let score = 0;
    score += Math.min(open.length, 5);
    reasons.push(plural(open.length, 'open item'));
    const inProgress = open.filter((k) => k.category === 'indeterminate').length;
    if (inProgress) {
      score += Math.min(inProgress, 3);
      reasons.push(`${inProgress} in progress`);
    }
    const high = open.filter((k) => isHighPriority(k.priority)).length;
    if (high) {
      score += Math.min(high, 3);
      reasons.push(`${high} high priority`);
    }
    const due = dueReason([e, ...open], ctx.now);
    if (due) {
      score += due.points;
      reasons.push(due.reason);
    }
    const waiting = open
      .flatMap((k) => k.links.filter((l) => l.direction === 'blocks' && l.category !== 'done'))
      .map((l) => ctx.byKey.get(l.key))
      .find((w) => w?.assignee && w.assignee.accountId !== topId);
    if (waiting) {
      score += 3;
      reasons.push(`Blocks ${waiting.key} (${personOf(ctx, waiting.assignee!.accountId, waiting.assignee!.name).name})`);
    }
    const active = isActive(ctx, topId);
    if (!active) {
      score += 3;
      reasons.push(`${holder.name} is no longer active`);
    }
    const lastUpdate = Math.min(...[e, ...kids].map((k) => daysSince(k.updated, ctx.now) ?? Infinity));
    if (lastUpdate <= 14) {
      score += 1;
      reasons.push(`Updated ${ago(lastUpdate)}`);
    }

    const ordered = [...open].sort(
      (a, b) =>
        Number(b.category === 'indeterminate') - Number(a.category === 'indeterminate') ||
        (daysUntil(a.due, ctx.now) ?? 9999) - (daysUntil(b.due, ctx.now) ?? 9999) ||
        a.key.localeCompare(b.key, undefined, { numeric: true }),
    );
    flags.push({
      id: `epic:${e.key}`,
      kind: 'epic',
      title: e.summary,
      key: e.key,
      ...(browse(ctx.input, e.key) ? { url: browse(ctx.input, e.key) } : {}),
      holder,
      holderActive: active,
      exposure,
      held,
      total,
      level: levelOf('epic', score),
      score,
      reasons,
      open: ordered.slice(0, 8).map((k) => ({
        key: k.key,
        summary: k.summary,
        status: k.status,
        ...(k.due ? { due: k.due } : {}),
        ...(browse(ctx.input, k.key) ? { url: browse(ctx.input, k.key) } : {}),
      })),
      candidates: [],
      ...(shadowFor(ctx, `epic:${e.key}`) ? { shadow: shadowFor(ctx, `epic:${e.key}`) } : {}),
    });
  }
  return flags;
}

function pageFlags(ctx: Ctx, epicTexts: Array<{ key: string; title: string; text: string }>): { flags: RadarFlag[]; unknown: number } {
  const flags: RadarFlag[] = [];
  let unknown = 0;
  for (const p of ctx.input.pages) {
    const holders = new Set((p.editors ?? []).filter((id) => !isApp(ctx, id)));
    if (!holders.size) {
      unknown++;
      continue;
    }
    if (p.ownerId && !isApp(ctx, p.ownerId)) holders.add(p.ownerId);
    for (const id of ctx.doneShadows.get(`page:${p.id}`) ?? []) holders.add(id);
    if (holders.size !== 1) continue;
    const [holderId] = [...holders];
    const holder = personOf(ctx, holderId);
    const reasons: string[] = [];
    let score = 0;
    const topic = pageTopic(p.title);
    if (topic) {
      score += topic.points;
      reasons.push(topic.label);
    }
    const rel = relatedEpic(p.title, epicTexts);
    if (rel) {
      score += 1;
      reasons.push(`Related to ${rel.key}`);
    }
    if ((p.version ?? 0) >= 5) {
      score += 1;
      reasons.push(`Edited ${p.version} times`);
    }
    const since = daysSince(p.updated, ctx.now);
    if (since !== undefined && since <= 30) {
      score += 1;
      reasons.push(`Updated ${ago(since)}`);
    } else if (since !== undefined && since > 365) {
      score -= 1;
      reasons.push('Not updated for over a year');
    }
    const active = isActive(ctx, holderId);
    if (!active) {
      score += 3;
      reasons.push(`${holder.name} is no longer active`);
    }
    flags.push({
      id: `page:${p.id}`,
      kind: 'page',
      title: p.title,
      ...(p.url ? { url: p.url } : {}),
      holder,
      holderActive: active,
      exposure: 'single',
      held: 1,
      total: 1,
      level: levelOf('page', score),
      score,
      reasons,
      open: [],
      ...(rel
        ? {
            related: {
              key: rel.key,
              title: rel.title,
              ...(browse(ctx.input, rel.key) ? { url: browse(ctx.input, rel.key) } : {}),
            },
          }
        : {}),
      ...(p.version ? { version: p.version } : {}),
      candidates: [],
      ...(shadowFor(ctx, `page:${p.id}`) ? { shadow: shadowFor(ctx, `page:${p.id}`) } : {}),
    });
  }
  return { flags, unknown };
}

/** Who could learn it: people already near the work, best first (at most 3). */
function candidatesFor(flag: RadarFlag, ctx: Ctx): ShadowCandidate[] {
  const pool = new Set([...ctx.assigned.keys(), ...ctx.edited.keys()]);
  pool.delete(flag.holder.accountId);
  const out: ShadowCandidate[] = [];
  const projectKey = ctx.input.project.key;
  for (const id of pool) {
    if (isApp(ctx, id) || !isActive(ctx, id)) continue;
    const mine = ctx.assigned.get(id) ?? [];
    const reasons: string[] = [];
    let score = 0;
    if (flag.kind === 'epic') {
      const kids = ctx.children.get(flag.key!) ?? [];
      const inEpic = kids.filter((k) => k.assignee?.accountId === id).length;
      if (inEpic) {
        score += 3 + 0.5 * Math.min(inEpic - 1, 2);
        reasons.push(`${plural(inEpic, 'item')} in this epic`);
      }
      const linked = kids.flatMap((k) => k.links.map((l) => ctx.byKey.get(l.key))).find((w) => w && w.assignee?.accountId === id && w.parentKey !== flag.key);
      if (linked) {
        score += 3;
        reasons.push(`Linked work: ${linked.key}`);
      }
      const other = mine.filter((w) => w.parentKey !== flag.key).length;
      if (other) {
        score += 0.5 * Math.min(other, 4);
        reasons.push(`${plural(other, 'other item')} in ${projectKey}`);
      }
    } else {
      if (flag.related) {
        const inRelated = (ctx.children.get(flag.related.key) ?? []).filter((k) => k.assignee?.accountId === id).length;
        if (inRelated) {
          score += 3 + 0.5 * Math.min(inRelated - 1, 2);
          reasons.push(`Works on ${flag.related.title}`);
        }
      }
      const pages = (ctx.edited.get(id) ?? []).filter((p) => `page:${p}` !== flag.id).length;
      if (pages) {
        score += 1 + 0.5 * Math.min(pages - 1, 2);
        reasons.push(`Edited ${plural(pages, 'other page')}`);
      }
      if (mine.length) {
        score += 0.5 * Math.min(mine.length, 4);
        reasons.push(`${plural(mine.length, 'item')} in ${projectKey}`);
      }
    }
    const holds = ctx.holds.get(id) ?? 0;
    if (score > 0 && holds) {
      score -= Math.min(holds, 3);
      reasons.push(`Already holds ${plural(holds, 'thing')} alone`);
    }
    if (score > 0)
      out.push({
        person: personOf(ctx, id, mine[0]?.assignee?.name),
        score,
        reasons,
      });
  }
  return out.sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name)).slice(0, 3);
}

export function buildRadar(input: RadarInput, now: Date): Radar {
  const ctx = context(input, now);
  const epics = epicFlags(ctx);
  const epicTexts = input.work
    .filter((w) => w.epic && w.category !== 'done')
    .map((e) => ({
      key: e.key,
      title: e.summary,
      text: [e.summary, ...(ctx.children.get(e.key) ?? []).map((k) => k.summary)].join(' '),
    }));
  const pages = pageFlags(ctx, epicTexts);
  const flags = [...epics, ...pages.flags];
  for (const f of flags) ctx.holds.set(f.holder.accountId, (ctx.holds.get(f.holder.accountId) ?? 0) + 1);
  for (const f of flags) f.candidates = candidatesFor(f, ctx);
  flags.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || Number(a.exposure === 'mostly') - Number(b.exposure === 'mostly') || b.score - a.score || a.title.localeCompare(b.title));

  const rows = new Map<string, RadarPersonRow>();
  for (const f of flags) {
    const r = rows.get(f.holder.accountId) ?? {
      person: f.holder,
      active: f.holderActive,
      single: 0,
      mostly: 0,
      high: 0,
    };
    if (f.exposure === 'single') r.single++;
    else r.mostly++;
    if (f.level === 'high') r.high++;
    rows.set(f.holder.accountId, r);
  }
  const people = [...rows.values()].sort((a, b) => b.single + b.mostly - (a.single + a.mostly) || b.high - a.high || a.person.name.localeCompare(b.person.name));

  return {
    version: 1,
    scannedAt: now.toISOString(),
    project: input.project,
    space: input.space,
    ...(input.siteUrl ? { siteUrl: input.siteUrl } : {}),
    checked: {
      epics: epicTexts.length,
      items: input.work.filter((w) => !w.epic && !w.shadow).length,
      pages: input.pages.length - pages.unknown,
      pagesUnknown: pages.unknown,
    },
    flags,
    people,
    gaps: input.gaps,
  };
}

// ---- Shadow tasks ----

export const shadowMarker = (ref: string) => `Baton shadow ref ${ref}`;

/** Fits Jira's 255-character summary. */
export function shadowSummary(flag: Pick<RadarFlag, 'holder' | 'title'>): string {
  const s = `Shadow ${flag.holder.name}: ${flag.title}`;
  return s.length > 250 ? `${s.slice(0, 249)}…` : s;
}

export interface ShadowDraft {
  shadow: Person;
  by: Person;
  ref: string;
}

/** What the shadow should learn and how, as the task's description. */
export function shadowAdf(flag: RadarFlag, d: ShadowDraft): Node {
  const holder = flag.holder.name;
  const first = firstName(holder);
  const what = flag.kind === 'epic' ? `${flag.key} ${flag.title}` : flag.title;
  const content: Node[] = [
    para(text(`${d.shadow.name} shadows ${holder} on `), link(what, flag.url), text(', so it no longer depends on one person.')),
    para(
      text(
        flag.kind === 'page'
          ? `Only ${holder} has edited this page${flag.version ? ` (${plural(flag.version, 'version')})` : ''}.`
          : flag.exposure === 'single'
            ? `Only ${holder} has worked on this epic so far (${plural(flag.total, 'work item')}).`
            : `${holder} has ${flag.held} of its ${flag.total} work items.`,
      ),
      flag.holderActive ? null : text(` ${holder} is no longer active, so start from what's written down.`),
    ),
  ];
  // Recency and the related epic are context for ranking, not reasons to learn it (the epic is linked below).
  const why = flag.reasons.filter((r) => !/^(Updated |Related to )/.test(r));
  if (why.length) content.push(para(strong('Why it matters')), bullets(why.map((r) => [text(r)])));
  if (flag.open.length) {
    content.push(para(strong('Start with')), bullets(flag.open.map((o) => [link(o.key, o.url), text(` ${o.summary} (${o.status}${o.due ? `, due ${formatDay(o.due)}` : ''})`)])));
  }
  if (flag.related) content.push(para(strong('Related work')), bullets([[link(`${flag.related.key} ${flag.related.title}`, flag.related.url)]]));
  const next = flag.open[0]?.key;
  const steps =
    flag.kind === 'epic'
      ? flag.holderActive
        ? [
            `Read the epic and its open work, then ask ${first} for a 30-minute walkthrough.`,
            `Pair with ${first} on ${next ?? 'the next item'}.`,
            `Take one item from start to finish, with ${first} reviewing.`,
          ]
        : ['Read the epic and its open work.', 'Ask whoever reviewed or tested this work what is missing.', 'Take one item from start to finish.']
      : flag.holderActive
        ? ["Read the page and note what's unclear.", `Walk through it with ${first} and fill the gaps together.`, 'Make the next update to the page yourself.']
        : ["Read the page and note what's unclear.", 'Check it against how things work today.', 'Make the next update to the page yourself.'];
  content.push(para(strong('Suggested steps')), ordered(steps.map((s) => [text(s)])));
  content.push(para(em(`Planned by ${d.by.name} with Baton's bus-factor radar. ${shadowMarker(d.ref)}`)));
  return doc(content);
}
