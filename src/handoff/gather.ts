// Gathering a handoff's context, as the signed-in user, one step per resolver call (each well under
// the 25 s resolver limit). Consumers can't act as the user (Spike C), so this can't be a job.
//
// Sources, in order of preference (PLAN 3.3):
// - Teamwork Graph first, for everything it covers.
// - Jira REST for open work, blockers, comments and epics: it's authoritative for status, and fills in
//   items the graph hasn't indexed yet (labelled in the pack).
// - Confluence page versions when the graph can't say who edited a page.
// - Jira comments and Confluence page bodies for decisions: the text the LLM reads and quotes are checked against.

import { ariResourceId } from '../core/seedPlan';
import { accountIdOf, type CandidateProfile, type GatheredContext, type GatherStepId, type JiraWork, type Person, type SourceDoc, type SourceStat, type TeamInfo } from '../core/handoff';
import { attachLinkAssignees, childrenJql, COMMENT_FIELDS, isAccountId, isIssueKey, issueComments, keysJql, openWorkJql, parsePeer, parseWork, PEER_FIELDS, updatedByJql, WORK_FIELDS } from '../core/jiraParse';
import { normaliseAll, normaliseNode, type RawNode } from '../core/normalise';
import { mapLimit } from '../core/concurrency';
import { isHandoverTitle } from '../core/execute';
import { candidatePool, classifyItems } from '../core/pack';
import { adfToText, clip, MIN_QUOTE_CHARS, storageToText } from '../core/text';
import { runCuratedQuery } from '../graph/client';
import { ITEM_QUERIES, PERSON_QUERIES, userAri } from '../graph/queries';
import { getPage, pageVersions } from '../confluence/rest';
import { approximateCount, bulkUsers, getComments, searchIssues } from '../jira/rest';

// Up to 8 pages (200 slots): deleted items keep occupying slots (Phase 2), and on the demo site the
// broad work query filled 4 pages with 53 deleted items out of 100 (Phase 3).
/** Person queries that feed a pack. Recently viewed doesn't show ownership. */
const PACK_QUERY_IDS = new Set(['userAssignedWorkItems', 'userCreatedContent', 'userTeams', 'userPullRequests', 'userCreatedLoomVideos', 'userCalendarEvents', 'userLoomMeetings', 'userWorkQuery']);
/** Open work items in one pack, earliest due first. More than this is said in the pack (`limits`). */
const MAX_OPEN_WORK = 100;
const MAX_PAGES_FOR_CONTRIBUTORS = 25;
const MAX_TEAMS = 10;
const MAX_CANDIDATES = 15;
// Decision sources (Phase 4): their own words only, capped so a pack costs cents of LLM time.
const MAX_COMMENT_SCOPE = 150;
const MAX_COMMENT_CHARS = 4_000;
const MAX_TEXT_PAGES = 15;
const MAX_PAGE_CHARS = 15_000;
const MAX_DOCUMENT_CHARS = 150_000;

export function emptyContext(subject: Person, viewer: string): GatheredContext {
  return { version: 1, subject, viewer, items: [], jira: {}, jiraOpenWorkKnown: false, epicPeers: {}, epicOwners: {}, pageContributors: {}, teams: [], candidates: {}, sources: [] };
}

export interface StepOutcome {
  summary: string;
  /** Nothing in this step could be read: shown as failed, though what was gathered before it still counts. */
  error?: string;
}

export async function runGatherStep(step: GatherStepId, ctx: GatheredContext, now: Date): Promise<StepOutcome> {
  switch (step) {
    case 'graph':
      return gatherGraph(ctx);
    case 'jira':
      return gatherJira(ctx);
    case 'knowledge':
      return gatherKnowledge(ctx, now);
    case 'people':
      return gatherPeople(ctx, now);
    case 'documents':
      return gatherDocuments(ctx, now);
  }
}

function setSources(ctx: GatheredContext, ids: (s: SourceStat) => boolean, fresh: SourceStat[]) {
  ctx.sources = [...ctx.sources.filter((s) => !ids(s)), ...fresh];
}

async function gatherGraph(ctx: GatheredContext): Promise<StepOutcome> {
  const queries = PERSON_QUERIES.filter((q) => PACK_QUERY_IDS.has(q.id));
  const subject = userAri(ctx.subject.accountId);
  const runs = await Promise.all(queries.map((q) => runCuratedQuery<RawNode>(q, subject, { maxPages: 8, timeBudgetMs: 15000 })));
  const found = normaliseAll(runs.map((r, i) => ({ queryId: queries[i].id, relationship: queries[i].relationship, nodes: r.nodes }))).items;
  ctx.items = found.filter((i) => !(i.type === 'page' && isHandoverTitle(i.title)));
  const stats: SourceStat[] = runs.map((r, i) => ({
    id: queries[i].id,
    label: queries[i].label,
    origin: 'graph',
    ok: r.ok,
    count: r.nodes.length,
    ...(r.unavailable ? { unavailable: r.unavailable } : {}),
    ms: r.ms,
    ...(r.hasMore && r.ok ? { more: true } : {}),
    ...(r.error?.kind === 'rate-limited' ? { busy: true } : {}),
    ...(r.error ? { error: r.error.message.slice(0, 200) } : {}),
  }));
  setSources(ctx, (s) => s.origin === 'graph' && PACK_QUERY_IDS.has(s.id), stats);
  const ok = stats.filter((s) => s.ok).length;
  const summary = `${ctx.items.length} items from ${ok} of ${stats.length} graph queries`;
  if (ok) return { summary };
  return { summary, error: stats.some((s) => s.busy) ? 'Teamwork Graph is busy right now. The pack uses Jira and Confluence instead.' : `Teamwork Graph didn't answer (${stats[0]?.error ?? 'no details'}). The pack uses Jira and Confluence instead.` };
}

interface SearchAll {
  ok: boolean;
  issues: Array<{ id: string; key: string; fields: Record<string, unknown> }>;
  error?: string;
  /** It stopped at `max`, and Jira has more. */
  more?: boolean;
  busy?: boolean;
}

async function searchAll(jql: string, fields: readonly string[], max: number): Promise<SearchAll> {
  const issues: SearchAll['issues'] = [];
  let token: string | undefined;
  do {
    const r = await searchIssues(jql, [...fields], Math.min(50, max - issues.length), token);
    if (!r.ok) return { ok: false, issues, error: `${r.status}: ${r.error}`, ...(r.status === 429 ? { busy: true } : {}) };
    issues.push(...r.data.issues);
    token = r.data.nextPageToken;
  } while (token && issues.length < max);
  return { ok: true, issues, ...(token ? { more: true } : {}) };
}

async function gatherJira(ctx: GatheredContext): Promise<StepOutcome> {
  const started = Date.now();
  if (!isAccountId(ctx.subject.accountId)) throw new Error('Unexpected account id format.');
  const open = await searchAll(openWorkJql(ctx.subject.accountId), WORK_FIELDS, MAX_OPEN_WORK);
  const work = open.issues.map(parseWork);
  delete ctx.jiraOpenWorkTotal;
  if (open.more) {
    const all = await approximateCount(`assignee = "${ctx.subject.accountId}" AND statusCategory != Done`);
    if (all.ok) ctx.jiraOpenWorkTotal = all.data.count;
  }
  const jira: Record<string, JiraWork> = Object.fromEntries(work.map((w) => [w.key, w]));
  ctx.jiraOpenWorkKnown = open.ok;

  // Epics the work sits in, plus epics the subject owns, and the items linked to their work.
  const epicKeys = [...new Set([...work.flatMap((w) => (w.parent ? [w.parent.key] : [])), ...work.filter((w) => w.isEpic).map((w) => w.key)])].filter(isIssueKey);
  const lookupKeys = [...new Set([...epicKeys, ...work.flatMap((w) => w.links.map((l) => l.key))])].filter((k) => isIssueKey(k) && !jira[k]).slice(0, 100);
  const looked = lookupKeys.length ? await searchAll(keysJql(lookupKeys), [...PEER_FIELDS, 'issuetype'], 100) : { ok: true, issues: [] };
  const linked = new Map<string, JiraWork>(looked.issues.map((i) => [i.key, parseWork(i)]));
  attachLinkAssignees(work, new Map([...linked, ...Object.entries(jira)]));
  for (const [k, w] of linked) jira[k] = w;

  const children = epicKeys.length ? await searchAll(childrenJql(epicKeys.slice(0, 50)), PEER_FIELDS, 200) : { ok: true, issues: [] };
  ctx.epicPeers = {};
  for (const p of children.issues.map(parsePeer)) if (p) (ctx.epicPeers[p.parentKey] ??= []).push(p);
  ctx.epicOwners = Object.fromEntries(epicKeys.map((k) => [k, jira[k]?.assignee]));
  ctx.jira = jira;

  const graphKeys = new Set(ctx.items.filter((i) => i.type === 'workItem' && i.relationships.includes('assignee')).map((i) => i.key));
  const jiraOnly = work.filter((w) => !graphKeys.has(w.key)).length;
  const graphAssigned = ctx.sources.find((s) => s.id === 'userAssignedWorkItems');
  const ms = Date.now() - started;
  setSources(ctx, (s) => s.origin === 'jira', [
    { id: 'jiraOpenWork', label: 'Open work (Jira)', origin: 'jira', ok: open.ok, count: work.length, ms, ...(open.more ? { more: true } : {}), ...(open.busy ? { busy: true } : {}), ...(open.error ? { error: open.error } : {}), ...(jiraOnly > 0 || graphAssigned?.ok === false ? { fallback: true } : {}) },
    { id: 'jiraLinked', label: 'Epics and linked items (Jira)', origin: 'jira', ok: looked.ok, count: linked.size, ...(looked.ok ? {} : { error: (looked as { error?: string }).error }) },
    { id: 'jiraEpicChildren', label: 'Other items in their epics (Jira)', origin: 'jira', ok: children.ok, count: children.issues.length, ...(children.ok ? {} : { error: (children as { error?: string }).error }) },
  ]);
  if (!open.ok) return { summary: '', error: open.busy ? 'Jira is busy right now. Open work comes from Teamwork Graph instead.' : `Jira didn't answer (${open.error}). Open work comes from Teamwork Graph instead.` };
  const of = open.more ? ` of ${ctx.jiraOpenWorkTotal ? `about ${ctx.jiraOpenWorkTotal}` : 'more'}` : '';
  return { summary: `${work.length}${of} open items (${jiraOnly} not in Teamwork Graph yet), ${children.issues.length} items in their epics, ${linked.size} epics and linked items` };
}

export function people(nodes: RawNode[], queryId: string): Person[] {
  const out: Person[] = [];
  for (const n of nodes) {
    const item = normaliseNode(n, queryId, 'member');
    const accountId = accountIdOf(item?.id);
    if (item && accountId) out.push({ accountId, name: item.title });
  }
  return out;
}

async function gatherKnowledge(ctx: GatheredContext, now: Date): Promise<StepOutcome> {
  const started = Date.now();
  const pages = classifyItems(ctx, now).knowledge.filter((i) => i.type === 'page').slice(0, MAX_PAGES_FOR_CONTRIBUTORS);
  let fromGraph = 0;
  let fromVersions = 0;
  let unknown = 0;
  const contributors: Record<string, Person[]> = {};
  await mapLimit(pages, 6, async (page) => {
    const run = await runCuratedQuery<RawNode>(ITEM_QUERIES.pageContributors, page.id, { maxPages: 2, timeBudgetMs: 8000 });
    const found = run.ok ? people(run.nodes, ITEM_QUERIES.pageContributors.id) : [];
    // Every page has at least its creator, so an empty answer means "not indexed", not "nobody".
    if (found.length) {
      contributors[page.id] = found;
      fromGraph++;
      return;
    }
    const pageId = ariResourceId(page.id);
    const versions = pageId && /^\d+$/.test(pageId) ? await pageVersions(pageId) : null;
    const ids = versions?.ok ? [...new Set(versions.data.results.map((v) => v.authorId).filter((a): a is string => Boolean(a)))] : [];
    if (ids.length) {
      contributors[page.id] = ids.map((accountId) => ({ accountId, name: accountId === ctx.subject.accountId ? ctx.subject.name : 'Unknown user' }));
      fromVersions++;
    } else unknown++;
  });
  ctx.pageContributors = contributors;

  const teamItems = ctx.items.filter((i) => i.type === 'team' && i.relationships.includes('member'));
  // Members of the first 10 teams only (MAX_TEAMS): people can be in dozens, and each lookup is a query.
  const teams: TeamInfo[] = await mapLimit(teamItems.map((t, i) => ({ t, i })), 5, async ({ t, i }): Promise<TeamInfo> => {
    if (i >= MAX_TEAMS) return { id: t.id, name: t.title, members: [], membersUnknown: true };
    const run = await runCuratedQuery<RawNode>(ITEM_QUERIES.teamMembers, t.id, { maxPages: 2, timeBudgetMs: 8000 });
    return run.ok ? { id: t.id, name: t.title, members: people(run.nodes, ITEM_QUERIES.teamMembers.id) } : { id: t.id, name: t.title, members: [], membersUnknown: true };
  });
  ctx.teams = teams;

  const withMembers = teams.filter((t) => !t.membersUnknown).length;
  setSources(ctx, (s) => s.id === 'pageContributors' || s.id === 'pageVersions' || s.id === 'teamMembers', [
    { id: 'pageContributors', label: 'Page contributors (graph)', origin: 'graph', ok: true, count: fromGraph, ms: Date.now() - started },
    ...(fromVersions ? [{ id: 'pageVersions', label: 'Page editors (Confluence page history)', origin: 'confluence' as const, ok: true, count: fromVersions, fallback: true }] : []),
    { id: 'teamMembers', label: 'Team members (graph)', origin: 'graph', ok: true, count: withMembers },
  ]);
  return {
    summary: `Editors of ${fromGraph + fromVersions} of ${pages.length} pages (${fromVersions} from page history${unknown ? `, ${unknown} unknown` : ''}); members of ${withMembers} of ${teams.length} teams`,
  };
}

async function gatherPeople(ctx: GatheredContext, now: Date): Promise<StepOutcome> {
  const started = Date.now();
  const pool = candidatePool(ctx, now, MAX_CANDIDATES).filter((p) => isAccountId(p.accountId));
  if (!pool.length) {
    ctx.candidates = {};
    setSources(ctx, (s) => s.id === 'candidates', [{ id: 'candidates', label: 'Possible successors', origin: 'jira', ok: true, count: 0 }]);
    return { summary: 'Nobody else is connected to this work yet' };
  }
  const [users, counts] = await Promise.all([
    bulkUsers(pool.map((p) => p.accountId)),
    mapLimit(pool, 8, async (p) => {
      const r = await approximateCount(`assignee = "${p.accountId}" AND statusCategory != Done`);
      return r.ok ? r.data.count : null;
    }),
  ]);
  const byId = new Map(users.ok ? users.data.values.map((u) => [u.accountId, u]) : []);
  const candidates: Record<string, CandidateProfile> = {};
  pool.forEach((p, i) => {
    const u = byId.get(p.accountId);
    // Not returned by the bulk lookup: keep them, but don't claim they're active.
    candidates[p.accountId] = { accountId: p.accountId, name: u?.displayName ?? p.name, active: u ? u.active : true, ...(u?.accountType ? { accountType: u.accountType } : {}), openWork: counts[i] };
  });
  ctx.candidates = candidates;
  const excluded = Object.values(candidates).filter((c) => !c.active || (c.accountType && c.accountType !== 'atlassian')).length;
  setSources(ctx, (s) => s.id === 'candidates', [
    { id: 'candidates', label: 'Possible successors and workload (Jira)', origin: 'jira', ok: users.ok, count: pool.length, ms: Date.now() - started, ...(users.ok ? {} : { error: `${users.status}: ${users.error}` }) },
  ]);
  return { summary: `${pool.length} possible successors looked up${excluded ? ` (${excluded} inactive or not people)` : ''}; workload known for ${counts.filter((c) => c !== null).length}` };
}

/**
 * Their own Jira comments and pages, as plain text, for decision extraction in the consumer.
 * Comments: on their work, the items linked to it, and everything in their epics (done items too:
 * decisions outlive the work), plus anything else they updated in the last 90 days.
 */
async function gatherDocuments(ctx: GatheredContext, now: Date): Promise<StepOutcome> {
  const started = Date.now();
  const subject = ctx.subject.accountId;
  const updatedJql = updatedByJql(subject);
  if (!updatedJql) throw new Error('Unexpected account id format.');

  const scopeKeys = [...new Set([...Object.keys(ctx.jira), ...Object.values(ctx.epicPeers).flat().map((p) => p.key)])].filter(isIssueKey).slice(0, MAX_COMMENT_SCOPE);
  const epics = Object.keys(ctx.epicOwners).filter(isIssueKey).slice(0, 50);
  const clauses = [scopeKeys.length ? keysJql(scopeKeys) : '', epics.length ? `parent in (${epics.join(', ')})` : ''].filter(Boolean);
  const none: SearchAll = { ok: true, issues: [] };
  const [around, updated] = await Promise.all([
    clauses.length ? searchAll(`(${clauses.join(' OR ')}) ORDER BY updated DESC`, COMMENT_FIELDS, 150) : Promise.resolve(none),
    searchAll(updatedJql, COMMENT_FIELDS, 50),
  ]);
  console.log(JSON.stringify({ event: 'handoff.updatedBy', ok: updated.ok, count: updated.issues.length, ...(updated.error ? { error: updated.error.slice(0, 200) } : {}) }));
  const issues = new Map(around.issues.map((i) => [i.key, i]));
  for (const i of updated.ok ? updated.issues : []) if (!issues.has(i.key)) issues.set(i.key, i);

  // Search results can hold only some comments of a busy item; read the newest 100 for up to 10 of those.
  const comments = new Map([...issues.values()].map((i) => [i.key, issueComments(i.fields.comment)]));
  const partial = [...comments.entries()].filter(([, c]) => c.total > c.comments.length).slice(0, 10);
  await mapLimit(partial, 5, async ([key]) => {
    const r = await getComments(key);
    if (r.ok) comments.set(key, issueComments(r.data));
  });

  const commentDocs: SourceDoc[] = [];
  for (const [key, { comments: list }] of comments) {
    const summary = issues.get(key)?.fields.summary;
    for (const c of list) {
      if (c.authorId !== subject) continue;
      const { text, truncated } = clip(adfToText(c.body), MAX_COMMENT_CHARS);
      if (text.length < MIN_QUOTE_CHARS) continue;
      commentDocs.push({
        id: `comment:${c.id}`,
        kind: 'comment',
        title: typeof summary === 'string' ? summary : key,
        key,
        authorId: subject,
        ...(c.created ? { createdAt: c.created } : {}),
        text,
        ...(truncated ? { truncated } : {}),
      });
    }
  }
  commentDocs.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));

  const pages = classifyItems(ctx, now).knowledge.filter((i) => i.type === 'page').slice(0, MAX_TEXT_PAGES);
  let pageFailures = 0;
  let notTheirs = 0;
  const pageDocs = (
    await mapLimit(pages, 5, async (item): Promise<SourceDoc | null> => {
      const pageId = ariResourceId(item.id);
      if (!pageId || !/^\d+$/.test(pageId)) return null;
      const r = await getPage(pageId);
      if (!r.ok) {
        pageFailures++;
        return null;
      }
      // Only text they wrote: pages they created or own.
      if (r.data.authorId !== subject && r.data.ownerId !== subject) {
        notTheirs++;
        return null;
      }
      const { text, truncated } = clip(storageToText(r.data.body?.storage?.value ?? ''), MAX_PAGE_CHARS);
      if (text.length < MIN_QUOTE_CHARS) return null;
      return {
        id: `page:${pageId}`,
        kind: 'page',
        title: r.data.title || item.title,
        ...(item.url ? { url: item.url } : {}),
        itemId: item.id,
        ...(r.data.authorId ? { authorId: r.data.authorId } : {}),
        ...(r.data.ownerId ? { ownerId: r.data.ownerId } : {}),
        ...(r.data.createdAt ? { createdAt: r.data.createdAt } : {}),
        text,
        ...(truncated ? { truncated } : {}),
      };
    })
  ).filter((d): d is SourceDoc => d !== null);

  // Comments first (short, and where decisions usually get written down), then pages, up to the cap.
  const documents: SourceDoc[] = [];
  let chars = 0;
  let left = 0;
  for (const d of [...commentDocs, ...pageDocs]) {
    if (chars + d.text.length > MAX_DOCUMENT_CHARS) {
      left++;
      continue;
    }
    documents.push(d);
    chars += d.text.length;
  }
  ctx.documents = documents;

  const nComments = documents.filter((d) => d.kind === 'comment').length;
  const nPages = documents.length - nComments;
  const onItems = new Set(documents.filter((d) => d.kind === 'comment').map((d) => d.key)).size;
  setSources(ctx, (s) => s.id === 'jiraComments' || s.id === 'pageText', [
    { id: 'jiraComments', label: 'Their comments (Jira)', origin: 'jira', ok: around.ok, count: nComments, ms: Date.now() - started, ...(around.error ? { error: around.error } : {}) },
    {
      id: 'pageText',
      label: 'Text of their pages (Confluence)',
      origin: 'confluence',
      ok: pages.length === 0 || pageFailures < pages.length,
      count: nPages,
      ...(pageFailures ? { error: `${pageFailures} of ${pages.length} pages couldn't be read` } : {}),
    },
  ]);
  const extras = [left ? `${left} left out to stay under the limit` : '', notTheirs ? `${notTheirs} pages created by others skipped` : ''].filter(Boolean);
  return {
    summary: `${nComments} of their comments on ${onItems} items and ${nPages} of their pages to read for decisions (${Math.round(chars / 1000)}k characters${extras.length ? `; ${extras.join('; ')}` : ''})`,
  };
}
