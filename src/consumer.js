// Phase 0 Spike C only (throwaway): can an async-events consumer call Teamwork Graph as the user?
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { runTask } from './spikeE';

const op = (name) => `Baton_${name}`;

async function probe(label, fn) {
  const t = Date.now();
  try {
    const res = await fn();
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text.slice(0, 500) };
    }
    const conn = body?.data && Object.values(body.data)[0];
    return {
      label,
      ms: Date.now() - t,
      status: res.status,
      requestId: res.headers.get('atl-request-id'),
      ok: res.ok && body?.data != null && !(body.errors && body.errors.length),
      count: conn?.edges ? conn.edges.length : undefined,
      echo: body?.data?.echo,
      accountId: body?.accountId,
      errors: body?.errors ? body.errors.map((e) => `${e.extensions?.classification || ''}: ${String(e.message).slice(0, 200)}`) : undefined,
      raw: body?.raw,
    };
  } catch (e) {
    return { label, ms: Date.now() - t, thrown: String(e?.message || e).slice(0, 500) };
  }
}

export async function handler(event, context) {
  const started = Date.now();
  // Spike E: an LLM call inside the consumer (no user context needed)
  if (event.body.kind === 'llm') {
    const { runId, task, model, pushedAt } = event.body;
    const result = await runTask(task, model);
    const record = { ...result, via: 'consumer', queueToStartSeconds: Math.round((started - pushedAt) / 1000), hasPrincipal: !!context?.principal?.accountId };
    console.log(`SPIKEE ${runId} consumer ${JSON.stringify(record)}`);
    await kvs.set(`spikeE:${runId}:consumer:${model}`, record, { ttl: { value: 7, unit: 'DAYS' } });
    return;
  }
  const { runId, n, pushedAt } = event.body;
  const accountId = context?.principal?.accountId;
  const userAri = accountId ? `ari:cloud:identity::user/${accountId}` : null;
  const echo = `query ${op('consumerEcho')} { echo(myString: "consumer") }`;
  const assigned = `query ${op('consumerAssigned')}($u: ID!) { atlassianUserAssignedJiraWorkItems(userId: $u, first: 25) { edges { node { __typename ... on JiraWorkItem { id key } } } } }`;
  const teams = `query ${op('consumerTeams')}($u: ID!) { atlassianUserInTeams(userId: $u, first: 25) { edges { node { __typename ... on AtlassianTeam { id displayName } } } } }`;

  const results = [];
  results.push(await probe('jira.myself.asUser()', () => api.asUser().requestJira(route`/rest/api/3/myself`)));
  results.push(await probe('twg.echo.asUser()', () => api.asUser().requestTeamworkGraph(echo)));
  if (userAri) {
    results.push(await probe('twg.assigned.asUser()', () => api.asUser().requestTeamworkGraph(assigned, { u: userAri })));
    results.push(await probe('twg.teams.asUser()', () => api.asUser().requestTeamworkGraph(teams, { u: userAri })));
    results.push(await probe('twg.echo.asUser(accountId)', () => api.asUser(accountId).requestTeamworkGraph(echo)));
  }

  const record = {
    runId,
    n,
    delaySeconds: event.delayInSeconds ?? 0,
    queueToStartSeconds: Math.round((started - pushedAt) / 1000),
    hasPrincipal: !!accountId,
    contextKeys: Object.keys(context || {}),
    retryCount: event.retryContext?.retryCount ?? 0,
    results,
    tookMs: Date.now() - started,
  };
  console.log(`SPIKEC ${runId} event${n} ${JSON.stringify(record)}`);
  await kvs.set(`spikeC:${runId}:${n}`, record, { ttl: { value: 7, unit: 'DAYS' } });
}
