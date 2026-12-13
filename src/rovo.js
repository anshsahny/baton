// Phase 0 Spike F only (throwaway): one GET action shared by the Rovo agent and the rovo:mcp server.
// Records which surface called it, whether as-user Jira/TWG calls work there, and how long it takes.
import api, { route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';

const op = (name) => `Baton_${name}`;

function logChunks(label, data) {
  const s = JSON.stringify(data);
  const CHUNK = 6000;
  const n = Math.max(1, Math.ceil(s.length / CHUNK));
  for (let i = 0; i < n; i++) console.log(`SPIKE rovo ${label} ${i + 1}/${n} ${s.slice(i * CHUNK, (i + 1) * CHUNK)}`);
}

async function timed(fn) {
  const t = Date.now();
  try {
    const r = await fn();
    return { ms: Date.now() - t, ...r };
  } catch (e) {
    return { ms: Date.now() - t, thrown: String(e?.message || e).slice(0, 300) };
  }
}

async function twg(query, variables) {
  const res = await api.asUser().requestTeamworkGraph(query, variables);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, requestId: res.headers.get('atl-request-id'), data: body.data, errors: body.errors?.map((e) => String(e.message).slice(0, 200)) };
}

export async function probe(payload, context) {
  const started = Date.now();
  const accountId = context?.principal?.accountId;
  const person = typeof payload?.person === 'string' ? payload.person.trim() : '';
  const surface = {
    payloadKeys: Object.keys(payload || {}),
    contextKeys: Object.keys(payload?.context || {}),
    moduleKey: payload?.context?.moduleKey,
    jira: payload?.context?.jira && { resourceType: payload.context.jira.resourceType, issueKey: payload.context.jira.issueKey, projectKey: payload.context.jira.projectKey },
    confluence: payload?.context?.confluence && { resourceType: payload.context.confluence.resourceType, contentId: payload.context.confluence.contentId },
    hasPrincipal: !!accountId,
    functionContextKeys: Object.keys(context || {}),
    installContext: context?.installContext,
  };

  const jiraMe = await timed(async () => {
    const r = await api.asUser().requestJira(route`/rest/api/3/myself`);
    const b = await r.json().catch(() => ({}));
    return { status: r.status, sameAsPrincipal: b.accountId ? b.accountId === accountId : undefined };
  });

  let target = accountId ? { accountId, displayName: 'you (the signed-in user)' } : null;
  let lookup;
  if (person) {
    lookup = await timed(async () => {
      const r = await api.asUser().requestJira(route`/rest/api/3/user/search?query=${person}&maxResults=${5}`);
      const users = await r.json().catch(() => []);
      const human = Array.isArray(users) ? users.filter((u) => u.accountType === 'atlassian' && u.active) : [];
      if (human[0]) target = { accountId: human[0].accountId, displayName: human[0].displayName };
      return { status: r.status, matches: human.length };
    });
  }

  let assigned;
  if (target) {
    assigned = await timed(async () => {
      const r = await twg(
        `query ${op('rovoAssigned')}($u: ID!) { atlassianUserAssignedJiraWorkItems(userId: $u, first: 25) { edges { node { __typename ... on JiraWorkItem { key summary webUrl } } } pageInfo { hasNextPage } } }`,
        { u: `ari:cloud:identity::user/${target.accountId}` },
      );
      const conn = r.data?.atlassianUserAssignedJiraWorkItems;
      const items = (conn?.edges || []).map((e) => e?.node).filter((n) => n?.key);
      return { status: r.status, requestId: r.requestId, ok: r.status === 200 && !!r.data && !(r.errors && r.errors.length), errors: r.errors, count: items.length, hasNextPage: conn?.pageInfo?.hasNextPage, items: items.slice(0, 5).map((n) => ({ key: n.key, summary: n.summary, url: n.webUrl })) };
    });
  }

  const cache = await timed(async () => {
    const res = await kvs.query().where('key', WhereConditions.beginsWith('spikeE:')).limit(5).getMany();
    return { readOk: true, entries: res.results.length };
  });

  const result = {
    probe: 'Baton Phase 0 Spike F',
    totalMs: Date.now() - started,
    surface,
    jiraAsUser: jiraMe,
    personLookup: person ? { query: person, ...lookup } : undefined,
    subject: target?.displayName || 'unknown (no user context)',
    teamworkGraphAsUser: assigned || 'skipped: no user context',
    kvsCacheRead: cache,
  };
  logChunks('action', { ...result, at: new Date().toISOString() });
  return result;
}
