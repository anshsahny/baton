// Answers for Baton's Rovo actions, shared by the agent, the handoff-planner skill and the MCP tools.
// Pure: no Forge imports. Each answer is compact JSON plus markdown that is ready to show, with links.
// Actions never write. Anything that changes Jira or Confluence links back to Baton, where a person
// reviews it first.

import { exposureText, type Radar, type RadarFlag } from './busfactor';
import { safeHref } from './adf';
import { SECTIONS, type Decision, type Pack, type PackAi, type PackItem, type Person, type Risk, type SectionId, type Suggestion } from './handoff';
import type { ReviewState } from './review';

export type ActionStatus = 'ok' | 'none' | 'partial' | 'ambiguous' | 'not_found' | 'error';

export interface ActionLink {
  label: string;
  url: string;
}

/** Where a pack came from: a handoff the viewer built in Baton, or a live read just now. */
export type PackSource =
  | { kind: 'handoff'; handoffId: string; status: string; builtAt: string; reason?: string; lastDay?: string; handedOver?: { reassigned: number; finishedAt?: string } }
  | { kind: 'live'; builtAt: string; cached: boolean; skipped: string[] };

export interface RadarSource {
  kind: 'radar';
  scannedAt: string;
  /** Scanned by this call (no earlier result for the project). */
  fresh: boolean;
}

export interface ActionResult {
  status: ActionStatus;
  /** One line for the agent: what happened. */
  message: string;
  /** The answer to show: a one-line summary, then the most important items as a list with links. */
  markdown: string;
  /** Where to act. Changes happen only in Baton, after a person reviews them. */
  baton?: ActionLink;
  source?: PackSource | RadarSource;
  data?: Record<string, unknown>;
}

// ---- People ----

const SELF = new Set(['me', 'myself', 'i', 'self', 'mine', 'my']);

export type PersonQuery = { kind: 'self' } | { kind: 'accountId'; id: string } | { kind: 'search'; text: string };

/** Empty, "me" → the signed-in user; an account id or identity ARI → that id; anything else → a name or email to search. */
export function parsePersonQuery(raw: unknown): PersonQuery {
  const q = typeof raw === 'string' ? raw.trim().replace(/^@/, '').trim() : '';
  if (!q || SELF.has(q.toLowerCase())) return { kind: 'self' };
  const ari = /^ari:cloud:identity::user\/([A-Za-z0-9:_-]+)$/.exec(q);
  if (ari) return { kind: 'accountId', id: ari[1] };
  if (/^\d{5,6}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q) || /^[0-9a-f]{24}$/i.test(q)) return { kind: 'accountId', id: q };
  return { kind: 'search', text: q.slice(0, 100) };
}

interface UserLike {
  accountId: string;
  displayName: string;
  emailAddress?: string;
}

/** One match, or one exact name/email match among several; otherwise ambiguous. */
export function pickUser<T extends UserLike>(users: readonly T[], text: string): { kind: 'one'; user: T } | { kind: 'many'; users: T[] } | { kind: 'none' } {
  if (!users.length) return { kind: 'none' };
  if (users.length === 1) return { kind: 'one', user: users[0] };
  const q = text.trim().toLowerCase();
  const exact = users.filter((u) => u.displayName.toLowerCase() === q || u.emailAddress?.toLowerCase() === q);
  if (exact.length === 1) return { kind: 'one', user: exact[0] };
  return { kind: 'many', users: users.slice(0, 5) };
}

export function ambiguousPerson(text: string, users: readonly UserLike[]): ActionResult {
  const names = users.map((u) => u.displayName);
  return {
    status: 'ambiguous',
    message: `"${text}" matches ${names.length} people. Ask which one, then call again with their full name or account ID.`,
    markdown: `"${md(text)}" matches several people:\n${names.map((n) => `- ${md(n)}`).join('\n')}\n\nWhich one do you mean?`,
    data: { matches: users.map((u) => ({ accountId: u.accountId, name: u.displayName })) },
  };
}

export function personNotFound(text: string): ActionResult {
  return {
    status: 'not_found',
    message: `No active person you can see matches "${text}". Ask for their full name or email.`,
    markdown: `I couldn't find anyone you can see called "${md(text)}". Try their full name or email.`,
  };
}

// ---- Formatting ----

/** Escapes markdown in text that came from Jira or Confluence. */
export const md = (t: string) => t.replace(/([\\`*_[\]<>|])/g, '\\$1').replace(/\s+/g, ' ').trim();
const mdLink = (text: string, url?: string) => (safeHref(url) ? `[${md(text)}](${safeHref(url)})` : md(text));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : undefined);
const more = (shown: number, total: number, what: string) => (total > shown ? `\n- …and ${plural(total - shown, `more ${what}`)}` : '');

/** "just now", "12 minutes ago", "3 hours ago", "2 days ago". */
export function age(iso: string, now: Date): string {
  const ms = now.getTime() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 120_000) return 'just now';
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} minutes ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${plural(h, 'hour')} ago`;
  return `${plural(Math.round(h / 24), 'day')} ago`;
}

const itemLabel = (i: { key?: string; title: string }) => (i.key ? `${i.key} ${i.title}` : i.title);

function itemLine(i: PackItem): string {
  const bits = [i.status, i.priority && i.priority !== 'Medium' ? i.priority : undefined, i.dueAt ? `due ${day(i.dueAt)}` : undefined].filter(Boolean);
  return `${mdLink(itemLabel(i), i.url)}${bits.length ? ` · ${bits.map((b) => md(String(b))).join(' · ')}` : ''}`;
}

const compactItem = (i: PackItem) => ({
  id: i.id,
  type: i.typeLabel,
  title: i.title,
  ...(i.key ? { key: i.key } : {}),
  ...(i.url ? { url: i.url } : {}),
  ...(i.status ? { status: i.status } : {}),
  ...(i.priority ? { priority: i.priority } : {}),
  ...(i.dueAt ? { due: i.dueAt.slice(0, 10) } : {}),
});

const sectionItems = (pack: Pack, id: SectionId) => pack.sections[id] ?? [];
const teamsOf = (pack: Pack) => SECTIONS.flatMap((s) => sectionItems(pack, s.id)).filter((i) => i.type === 'team');
const commitmentsOf = (pack: Pack) => sectionItems(pack, 'commitments').filter((i) => i.type !== 'team');

export function sourceLine(source: PackSource, subject: Person, now: Date): string {
  if (source.kind === 'live') {
    const skipped = source.skipped.length ? ` Not checked in time: ${source.skipped.join(', ')}.` : '';
    return `_Read ${source.cached ? age(source.builtAt, now) : 'just now'} as you: only what you can see.${skipped}_`;
  }
  const done = source.handedOver ? ` Handed over${source.handedOver.finishedAt ? ` ${day(source.handedOver.finishedAt)}` : ''}: ${plural(source.handedOver.reassigned, 'item')} reassigned.` : '';
  return `_From your handoff for ${md(subject.name)} in Baton (${md(source.status)}, built ${day(source.builtAt)}).${done}_`;
}

function gapsLine(pack: Pack): string {
  const gaps = Object.entries(pack.gaps).filter(([, v]) => v && v.length);
  const limits = [...new Set(Object.values(pack.limits ?? {}))].map((l) => `\n\n${md(l)}`).join('');
  if (!gaps.length) return limits;
  const label = (id: string) => SECTIONS.find((s) => s.id === id)?.label ?? id;
  return `${limits}\n\nMay be incomplete${pack.busy ? ', because Atlassian was busy (ask again in a minute)' : ''}: ${gaps.map(([id, srcs]) => `${label(id)} (${(srcs ?? []).map(md).join(', ')})`).join('; ')}.`;
}

// ---- get-person-context ----

export interface PersonContextExtras {
  /** Flags the person holds in the viewer's latest radar scan. */
  heldAlone?: { radar: Pick<Radar, 'project' | 'scannedAt'>; flags: RadarFlag[] };
  baton: ActionLink;
}

export function personContextAnswer(pack: Pack, source: PackSource, extras: PersonContextExtras, now: Date): ActionResult {
  const who = pack.subject;
  const open = sectionItems(pack, 'openWork');
  const code = sectionItems(pack, 'inFlightCode');
  const pages = sectionItems(pack, 'knowledge').filter((i) => i.type !== 'team');
  const commitments = commitmentsOf(pack);
  const teams = teamsOf(pack);
  const high = pack.risks.filter((r) => r.severity === 'high').length;
  const counts = [plural(open.length, 'open work item'), code.length ? plural(code.length, 'pull request') : '', plural(pages.length, 'page'), commitments.length ? plural(commitments.length, 'goal or commitment', 'goals or commitments') : '']
    .filter(Boolean)
    .join(', ');
  const parts = [`**${md(who.name)}** has ${counts}${teams.length ? `, and is in ${plural(teams.length, 'team')}` : ''}.`, sourceLine(source, who, now)];
  if (open.length) parts.push(`Open work:\n${open.slice(0, 8).map((i) => `- ${itemLine(i)}`).join('\n')}${more(8, open.length, 'item')}`);
  if (code.length) parts.push(`In-flight code:\n${code.slice(0, 5).map((i) => `- ${itemLine(i)}`).join('\n')}${more(5, code.length, 'pull request')}`);
  if (pages.length) parts.push(`Pages they own or edit:\n${pages.slice(0, 6).map((i) => `- ${mdLink(i.title, i.url)}`).join('\n')}${more(6, pages.length, 'page')}`);
  if (commitments.length) parts.push(`Goals and commitments:\n${commitments.slice(0, 5).map((i) => `- ${itemLine(i)}`).join('\n')}${more(5, commitments.length, 'item')}`);
  if (teams.length) parts.push(`Teams: ${teams.slice(0, 8).map((t) => md(t.title)).join(', ')}${teams.length > 8 ? ` and ${teams.length - 8} more` : ''}.`);
  const held = extras.heldAlone;
  if (held?.flags.length) parts.push(heldAloneBlock(held, now));
  if (pack.risks.length) parts.push(`If they left tomorrow: ${plural(pack.risks.length, 'risk')}, ${high} high. Get the handoff pack for the details.`);
  parts.push(`${mdLink(extras.baton.label, extras.baton.url)}${gapsLine(pack)}`);
  return {
    status: source.kind === 'live' && source.skipped.length ? 'partial' : 'ok',
    message: `${who.name}: ${counts}.`,
    markdown: parts.join('\n\n'),
    baton: extras.baton,
    source,
    data: {
      person: who,
      counts: { openWork: open.length, inFlightCode: code.length, pages: pages.length, commitments: commitments.length, teams: teams.length, risks: pack.risks.length, highRisks: high },
      openWork: open.slice(0, 25).map(compactItem),
      pages: pages.slice(0, 15).map(compactItem),
      teams: teams.map((t) => t.title),
      ...(held?.flags.length ? { heldAlone: held.flags.slice(0, 15).map(compactFlag) } : {}),
    },
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type HeldAlone = NonNullable<PersonContextExtras['heldAlone']>;

/** What the person holds alone, from the viewer's latest radar scan. */
function heldAloneBlock(held: HeldAlone, now: Date): string {
  return `Only they know (bus-factor radar for ${md(placeName(held.radar.project))}, scanned ${age(held.radar.scannedAt, now)}):\n${held.flags
    .slice(0, 6)
    .map((f) => `- **${cap(f.level)}** · ${mdLink(itemLabel({ key: f.key, title: f.title }), f.url)}: ${md(exposureText(f))}`)
    .join('\n')}${more(6, held.flags.length, 'item')}`;
}

// ---- get-handoff-pack ----

/** The successor the handoff would use: the reviewer's choice, else Baton's first suggestion. */
function chosen(item: PackItem, review?: ReviewState): { person: Person | null; byReviewer: boolean; suggestion?: Suggestion } {
  const eff = review?.items[item.id];
  const suggestion = item.successors[0];
  if (eff?.changed) return { person: eff.successor, byReviewer: true, ...(suggestion ? { suggestion } : {}) };
  return { person: suggestion ? { accountId: suggestion.accountId, name: suggestion.name } : null, byReviewer: false, ...(suggestion ? { suggestion } : {}) };
}

const needing = (pack: Pack, review?: ReviewState) => SECTIONS.flatMap((s) => sectionItems(pack, s.id)).filter((i) => i.needsSuccessor && (review?.items[i.id]?.include ?? true));

function riskLine(r: Risk, pack: Pack): string {
  const item = SECTIONS.flatMap((s) => sectionItems(pack, s.id)).find((i) => r.itemIds.includes(i.id));
  return `- **${cap(r.severity)}** · ${md(r.title)}${r.detail ? `: ${md(r.detail)}` : ''}${item?.url ? ` (${mdLink(item.key ?? 'open', item.url)})` : ''}`;
}

export interface HandoffPackLinks {
  baton: ActionLink;
  siteUrl?: string;
  heldAlone?: HeldAlone;
}

/** Everything a handoff needs in one answer, so an agent can plan one with a single call. */
export function handoffPackAnswer(pack: Pack, source: PackSource, links: HandoffPackLinks, now: Date, review?: ReviewState): ActionResult {
  const who = pack.subject;
  const items = needing(pack, review);
  const withOwner = items.filter((i) => chosen(i, review).person);
  const high = pack.risks.filter((r) => r.severity === 'high');
  const head = `**Handoff pack for ${md(who.name)}**: ${plural(items.length, 'item')} need${items.length === 1 ? 's' : ''} a new owner (${withOwner.length} with a suggested successor, ${items.length - withOwner.length} without). ${plural(pack.risks.length, 'risk')}, ${high.length} high.`;
  const parts = [head, sourceLine(source, who, now)];
  if (source.kind === 'handoff' && (source.reason || source.lastDay)) parts.push(`${md(source.reason ?? '')}${source.lastDay ? ` · last day ${day(source.lastDay)}` : ''}`.replace(/^ · /, ''));
  if (pack.solo) parts.push(pack.soloHint ? md(pack.soloHint) : 'Nobody else is connected to this work, so Baton has no one to suggest.');
  if (pack.risks.length) parts.push(`Top risks:\n${pack.risks.slice(0, 6).map((r) => riskLine(r, pack)).join('\n')}${more(6, pack.risks.length, 'risk')}`);
  if (links.heldAlone?.flags.length) parts.push(heldAloneBlock(links.heldAlone, now));
  if (items.length) {
    parts.push(
      `Needs a new owner:\n${items
        .slice(0, 12)
        .map((i) => {
          const c = chosen(i, review);
          return `- ${itemLine(i)} → ${c.person ? `${md(c.person.name)}${c.byReviewer ? ' (your choice)' : c.suggestion ? ` (${c.suggestion.confidence})` : ''}` : 'no suggestion yet'}`;
        })
        .join('\n')}${more(12, items.length, 'item')}`,
    );
  }
  const ai = pack.ai;
  const decisions = source.kind === 'handoff' && ai ? keptDecisions(ai, review) : [];
  if (source.kind === 'live') parts.push('Decisions are extracted only when you build the handoff in Baton.');
  else if (ai?.status === 'pending') parts.push('Baton is still reading their comments and pages for decisions. Ask again in a minute.');
  else if (decisions.length) {
    const rest = decisions.length - 3;
    parts.push(`Decisions they recorded, each quoted word for word:\n${decisions.slice(0, 3).map((d) => decisionLine(d, links.siteUrl)).join('\n')}${rest > 0 ? `\n- …and ${plural(rest, 'more decision')}: ask for the decisions to see them all.` : ''}`);
  } else if (ai) parts.push(ai.decisionsStatus === 'failed' || ai.status === 'unavailable' ? "Baton couldn't read decisions for this handoff." : 'Baton found no decisions it could quote word for word.');
  parts.push(`${mdLink(links.baton.label, links.baton.url)}: reassigning work, comments and the handover page happen there, after you review them.${gapsLine(pack)}`);
  return {
    status: source.kind === 'live' && source.skipped.length ? 'partial' : 'ok',
    message: `${plural(items.length, 'item')} need a new owner; ${plural(pack.risks.length, 'risk')} (${high.length} high).`,
    markdown: parts.join('\n\n'),
    baton: links.baton,
    source,
    data: {
      person: who,
      counts: { needOwner: items.length, withSuggestion: withOwner.length, risks: pack.risks.length, highRisks: high.length, decisions: decisions.length },
      risks: pack.risks.slice(0, 15).map((r) => ({ severity: r.severity, kind: r.kind, title: r.title, detail: r.detail })),
      items: items.slice(0, 30).map((i) => {
        const c = chosen(i, review);
        return { ...compactItem(i), successor: c.person?.name ?? null, ...(c.byReviewer ? { chosenByReviewer: true } : c.suggestion ? { confidence: c.suggestion.confidence } : {}) };
      }),
      ...(links.heldAlone?.flags.length ? { heldAlone: links.heldAlone.flags.slice(0, 10).map(compactFlag) } : {}),
      ...(decisions.length ? { decisions: decisions.slice(0, 5).map((d) => compactDecision(d, links.siteUrl)) } : {}),
    },
  };
}

// ---- suggest-successors ----

/** Normalises "phx3-25" → "PHX3-25"; anything else → undefined. */
export function workItemKey(raw: unknown): string | undefined {
  const k = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/.test(k) ? k : undefined;
}

export function successorsAnswer(pack: Pack, source: PackSource, links: { baton: ActionLink }, now: Date, opts: { workItem?: string; review?: ReviewState } = {}): ActionResult {
  const who = pack.subject;
  const all = needing(pack, opts.review);
  const items = opts.workItem ? all.filter((i) => i.key === opts.workItem) : all;
  if (opts.workItem && !items.length) {
    return {
      status: 'not_found',
      message: `${opts.workItem} isn't in ${who.name}'s open work, so Baton has no successor for it.`,
      markdown: `${md(opts.workItem)} isn't one of ${md(who.name)}'s open items that need a new owner. ${sourceLine(source, who, now)}`,
      baton: links.baton,
      source,
    };
  }
  const suggested = items.filter((i) => i.successors.length);
  const lines = items.slice(0, 15).map((i) => {
    const c = chosen(i, opts.review);
    const s = i.successors;
    if (!s.length && !c.person) return `- ${itemLine(i)}: no suggestion: nobody you can see works near it.`;
    const top = s[0];
    const head = c.byReviewer ? `**${md(c.person?.name ?? 'Nobody (left unassigned)')}** (your choice in review)` : `**${md(top.name)}** (${top.confidence})`;
    const why = !c.byReviewer && top.reasons.length ? `: ${top.reasons.slice(0, 3).map(md).join('; ')}` : '';
    const also = s.slice(c.byReviewer ? 0 : 1, c.byReviewer ? 2 : 3).filter((x) => x.accountId !== c.person?.accountId);
    return `- ${itemLine(i)} → ${head}${why}${also.length ? `. Also: ${also.map((x) => `${md(x.name)} (${x.confidence})`).join(', ')}` : ''}`;
  });
  const head = opts.workItem
    ? `**Who could take over ${md(opts.workItem)}** from ${md(who.name)}:`
    : `**Who could take over ${md(who.name)}'s work**: suggestions for ${suggested.length} of ${plural(items.length, 'item')}.`;
  const parts = [head, sourceLine(source, who, now)];
  if (pack.solo) parts.push(pack.soloHint ? md(pack.soloHint) : 'Nobody else is connected to this work, so Baton has no one to suggest.');
  if (lines.length) parts.push(`${lines.join('\n')}${more(15, items.length, 'item')}`);
  parts.push(`Suggestions come from who works on the same epics, linked work, pages and teams, and how much open work they already have. ${mdLink(links.baton.label, links.baton.url)} to change them and hand over.${gapsLine(pack)}`);
  return {
    status: source.kind === 'live' && source.skipped.length ? 'partial' : 'ok',
    message: `Suggestions for ${suggested.length} of ${plural(items.length, 'item')}.`,
    markdown: parts.join('\n\n'),
    baton: links.baton,
    source,
    data: {
      person: who,
      items: items.slice(0, 30).map((i) => {
        const c = chosen(i, opts.review);
        return {
          ...compactItem(i),
          ...(c.byReviewer ? { chosenByReviewer: c.person?.name ?? null } : {}),
          suggestions: i.successors.slice(0, 3).map((s) => ({ name: s.name, confidence: s.confidence, reasons: s.reasons.slice(0, 4) })),
        };
      }),
    },
  };
}

// ---- get-decisions ----

/** Work items found by Jira search have no url: link them from the site address. */
export function linkPack(pack: Pack, siteUrl?: string): Pack {
  if (!siteUrl) return pack;
  const link = (i: PackItem): PackItem => (!i.url && i.key && /^[A-Z][A-Z0-9_]*-\d+$/.test(i.key) ? { ...i, url: `${siteUrl}/browse/${i.key}` } : i);
  const sections = Object.fromEntries(Object.entries(pack.sections).map(([id, items]) => [id, items.map(link)])) as Pack['sections'];
  return { ...pack, sections };
}

/** The decision's source; comments from older packs have no url, so link them from the site address. */
export function decisionUrl(d: Decision, siteUrl?: string): string | undefined {
  if (d.url) return d.url;
  const id = /^comment:(\d+)$/.exec(d.sourceId)?.[1];
  return d.sourceKind === 'comment' && d.key && id && siteUrl ? `${siteUrl}/browse/${d.key}?focusedCommentId=${id}` : undefined;
}

function decisionSource(d: Decision, siteUrl?: string): string {
  const label = d.sourceKind === 'comment' ? `comment on ${d.key ?? d.sourceTitle}` : d.sourceTitle;
  return mdLink(label, decisionUrl(d, siteUrl));
}

/** The decisions the reviewer kept (all of them until a reviewer drops one). */
function keptDecisions(ai: PackAi, review?: ReviewState): Decision[] {
  return ai.decisions.filter((d) => review?.decisions[d.id] !== false);
}

function decisionLine(d: Decision, siteUrl?: string): string {
  return `- **${md(d.decision).replace(/\.$/, '')}**: “${md(d.quote)}” (${decisionSource(d, siteUrl)}${d.createdAt ? `, ${day(d.createdAt)}` : ''})`;
}

function compactDecision(d: Decision, siteUrl?: string) {
  const url = decisionUrl(d, siteUrl);
  return { decision: d.decision, quote: d.quote, source: d.sourceKind === 'comment' ? `Comment on ${d.key ?? d.sourceTitle}` : d.sourceTitle, ...(url ? { url } : {}), ...(d.key ? { key: d.key } : {}), ...(d.createdAt ? { date: d.createdAt.slice(0, 10) } : {}) };
}

/** Only from a handoff built in Baton: every quote was found word for word in its source. */
export function decisionsAnswer(pack: Pack, source: Extract<PackSource, { kind: 'handoff' }>, links: { baton: ActionLink; siteUrl?: string }, now: Date, review?: ReviewState): ActionResult {
  const who = pack.subject;
  const ai = pack.ai;
  if (!ai || ai.status === 'pending') {
    return {
      status: 'partial',
      message: `Baton is still reading ${who.name}'s comments and pages for decisions. Try again in a minute.`,
      markdown: `Baton is still reading ${md(who.name)}'s comments and pages for decisions. Try again in a minute, or ${mdLink(lowerFirst(links.baton.label), links.baton.url)}.`,
      baton: links.baton,
      source,
    };
  }
  const decisions = keptDecisions(ai, review);
  if (!decisions.length) {
    const why = ai.decisionsStatus === 'failed' || ai.status === 'unavailable' ? (ai.note ? ` ${md(ai.note)}` : ' The AI step failed.') : ` Baton read ${plural(ai.documents, 'comment or page', 'comments and pages')} and found none it could quote word for word.`;
    return {
      status: 'none',
      message: `No verified decisions for ${who.name}.`,
      markdown: `No verified decisions for ${md(who.name)}.${why} ${sourceLine(source, who, now)}`,
      baton: links.baton,
      source,
    };
  }
  const lines = decisions.slice(0, 12).map((d) => decisionLine(d, links.siteUrl));
  return {
    status: 'ok',
    message: `${plural(decisions.length, 'decision')}, each quoted word for word from its source.`,
    markdown: [
      `**${plural(decisions.length, 'decision')} ${md(who.name)} recorded**, each quoted word for word from its source:`,
      sourceLine(source, who, now),
      `${lines.join('\n')}${more(12, decisions.length, 'decision')}`,
      mdLink(links.baton.label, links.baton.url),
    ].join('\n\n'),
    baton: links.baton,
    source,
    data: {
      person: who,
      decisions: decisions.slice(0, 30).map((d) => compactDecision(d, links.siteUrl)),
    },
  };
}

export function noDecisionsYet(subject: Person, links: { baton: ActionLink }): ActionResult {
  return {
    status: 'none',
    message: `You haven't built a handoff for ${subject.name} in Baton, so no decisions have been extracted and verified yet.`,
    markdown: `Baton extracts decisions when you build a handoff for ${md(subject.name)}: it reads their comments and pages and keeps only decisions it can quote word for word. ${mdLink(links.baton.label, links.baton.url)}; the decisions are ready about a minute after the pack.`,
    baton: links.baton,
  };
}

// ---- find-single-points-of-failure ----

const compactFlag = (f: RadarFlag) => ({
  id: f.id,
  kind: f.kind,
  title: f.title,
  ...(f.key ? { key: f.key } : {}),
  ...(f.url ? { url: f.url } : {}),
  level: f.level,
  exposure: f.exposure,
  holder: f.holder.name,
  ...(f.kind === 'epic' ? { held: `${f.held}/${f.total}` } : {}),
  reasons: f.reasons.slice(0, 6),
  ...(f.shadow ? { shadow: { key: f.shadow.key, assignee: f.shadow.assignee?.name, done: f.shadow.done } } : f.candidates[0] ? { suggestedShadow: f.candidates[0].person.name } : {}),
});

function flagLine(f: RadarFlag): string {
  const what = f.kind === 'epic' ? `Epic ${mdLink(itemLabel({ key: f.key, title: f.title }), f.url)}` : `Page ${mdLink(f.title, f.url)}`;
  const reasons = f.reasons.filter((r) => !/^Updated /.test(r)).slice(0, 3);
  const next = f.shadow
    ? ` Shadow ${f.shadow.done ? 'done' : 'planned'}: ${mdLink(f.shadow.key, f.shadow.url)}${f.shadow.assignee ? ` (${md(f.shadow.assignee.name)})` : ''}.`
    : f.candidates[0]
      ? ` Suggested shadow: ${md(f.candidates[0].person.name)}${f.candidates[0].reasons[0] ? ` (${md(f.candidates[0].reasons[0])})` : ''}.`
      : '';
  return `- **${cap(f.level)}** · ${what}: ${md(exposureText(f))}.${reasons.length ? ` ${reasons.map(md).join('; ')}.` : ''}${next}`;
}

/** "Phoenix Payments (PHX)"; a name that already shows its key stays as it is. */
const placeName = (p: { key: string; name: string }) => (p.name.includes(p.key) ? p.name : `${p.name} (${p.key})`);

/** "Open the radar" → "open the radar", for the middle of a sentence. */
const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

export function radarAnswer(radar: Radar, source: RadarSource, links: { baton: ActionLink }, now: Date): ActionResult {
  const place = placeName(radar.project);
  const single = radar.flags.filter((f) => f.exposure === 'single').length;
  const mostly = radar.flags.length - single;
  const when = source.fresh ? 'scanned just now' : `scanned ${age(source.scannedAt, now)}`;
  const checked = `Checked ${plural(radar.checked.epics, 'open epic')} (${plural(radar.checked.items, 'work item')}) in ${md(radar.project.key)}${radar.space ? ` and ${plural(radar.checked.pages, 'page')} in ${md(radar.space.name)}` : ''}.`;
  if (!radar.flags.length) {
    return {
      status: 'ok',
      message: `Nothing in ${place} depends on one person (${when}).`,
      markdown: `**Nothing in ${md(place)} depends on one person**, ${when}. ${checked}\n\n${mdLink(links.baton.label, links.baton.url)}`,
      baton: links.baton,
      source,
      data: { project: radar.project, flags: [] },
    };
  }
  const people = radar.people
    .slice(0, 5)
    .map((p) => `${md(p.person.name)} (${[p.single ? `${p.single} only` : '', p.mostly ? `${p.mostly} mostly` : ''].filter(Boolean).join(', ')})`)
    .join(' · ');
  const parts = [
    `**${plural(radar.flags.length, 'single point of failure', 'single points of failure')} in ${md(place)}**, ${when}: ${single} held by one person alone, ${mostly} mostly by one person.`,
    checked,
    `Who holds the most alone: ${people}.`,
    `${radar.flags.slice(0, 10).map(flagLine).join('\n')}${more(10, radar.flags.length, 'item')}`,
  ];
  if (radar.gaps.length) parts.push(`May be incomplete: ${radar.gaps.slice(0, 3).map(md).join(' ')}`);
  parts.push(`To plan a shadow (a task for a second person to learn it), ${mdLink(lowerFirst(links.baton.label), links.baton.url)}.${!source.fresh ? ' Scan again there for up-to-date results.' : ''}`);
  return {
    status: 'ok',
    message: `${plural(radar.flags.length, 'single point of failure', 'single points of failure')} in ${place} (${when}).`,
    markdown: parts.join('\n\n'),
    baton: links.baton,
    source,
    data: {
      project: radar.project,
      ...(radar.space ? { space: radar.space } : {}),
      checked: radar.checked,
      people: radar.people.slice(0, 10).map((p) => ({ name: p.person.name, only: p.single, mostly: p.mostly, high: p.high })),
      flags: radar.flags.slice(0, 25).map(compactFlag),
    },
  };
}

/** Projects the viewer can scan, matched by key (exact) or name (exact, then contains). */
export function matchProject<T extends { key: string; name: string }>(projects: readonly T[], scope: string): T | T[] | undefined {
  const q = scope.trim().toLowerCase();
  if (!q) return undefined;
  const byKey = projects.find((p) => p.key.toLowerCase() === q);
  if (byKey) return byKey;
  const byName = projects.filter((p) => p.name.toLowerCase() === q);
  if (byName.length === 1) return byName[0];
  const partial = projects.filter((p) => p.name.toLowerCase().includes(q));
  return partial.length === 1 ? partial[0] : partial.length ? partial.slice(0, 8) : undefined;
}
