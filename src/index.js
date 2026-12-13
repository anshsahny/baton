// Phase 0 spikes only (throwaway). In Phase 1 all Teamwork Graph access moves to src/graph/client.ts.
import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { kvs, WhereConditions } from '@forge/kvs';
import { listModels, runTask } from './spikeE';

const resolver = new Resolver();
const spikeQueue = new Queue({ key: 'spike-c' });

// Spike C: push one immediate and one delayed event; the consumer records what it could do as the user.
resolver.define('spikeCStart', async ({ payload }) => {
  const { runId } = payload;
  const pushedAt = Date.now();
  const immediate = await spikeQueue.push({ body: { runId, n: 1, pushedAt } });
  const delayed = await spikeQueue.push({ body: { runId, n: 2, pushedAt }, delayInSeconds: 90 });
  return { jobIds: [immediate.jobId, delayed.jobId] };
});

// Spike D: Confluence REST as the user, from the Jira-installed app's backend.
const readBody = async (res) => {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 1000) };
  }
};
resolver.define('confSpaces', async () => {
  try {
    const res = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=${25}`);
    return { status: res.status, body: await readBody(res) };
  } catch (e) {
    return { thrown: String(e?.message || e) };
  }
});
resolver.define('confCreatePage', async ({ payload }) => {
  const { spaceId, title, html } = payload;
  try {
    const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ spaceId, status: 'current', title, body: { representation: 'storage', value: html } }),
    });
    return { status: res.status, body: await readBody(res) };
  } catch (e) {
    return { thrown: String(e?.message || e) };
  }
});

// Spike E: Forge LLM from a resolver (25 s limit) and from the consumer (up to 300 s here).
resolver.define('llmList', async () => listModels());
resolver.define('llmTask', async ({ payload }) => runTask(payload.task, payload.model));
resolver.define('llmConsumerStart', async ({ payload }) => {
  const { runId, task, model } = payload;
  const { jobId } = await spikeQueue.push({ body: { kind: 'llm', runId, task, model, pushedAt: Date.now() } });
  return { jobId };
});
resolver.define('kvsPrefix', async ({ payload }) => {
  const res = await kvs.query().where('key', WhereConditions.beginsWith(payload.prefix)).getMany();
  return res.results.map((r) => r.value);
});

resolver.define('spikeCResult', async ({ payload }) => {
  const { runId } = payload;
  const res = await kvs.query().where('key', WhereConditions.beginsWith(`spikeC:${runId}:`)).getMany();
  return res.results.map((r) => r.value);
});

const TRACE_HEADERS = ['atl-traceid', 'atl-request-id', 'x-request-id', 'x-trace-id'];

// Raw Teamwork Graph call as the current user. Returns status, timing, trace ids and the parsed body.
resolver.define('twg', async ({ payload }) => {
  const { query, variables, operationName } = payload;
  const started = Date.now();
  const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
  const ms = Date.now() - started;
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 2000) };
  }
  const headers = {};
  for (const h of TRACE_HEADERS) {
    const v = res.headers.get(h);
    if (v) headers[h] = v;
  }
  return { status: res.status, ms, headers, body };
});

// Writes spike results to the app log in chunks, so they can be read with `forge logs`.
resolver.define('report', ({ payload }) => {
  const { runId, label, data } = payload;
  const s = JSON.stringify(data);
  const CHUNK = 6000;
  const n = Math.max(1, Math.ceil(s.length / CHUNK));
  for (let i = 0; i < n; i++) {
    console.log(`SPIKE ${runId} ${label} ${i + 1}/${n} ${s.slice(i * CHUNK, (i + 1) * CHUNK)}`);
  }
  return { chunks: n };
});

export const handler = resolver.getDefinitions();
