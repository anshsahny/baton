// Phase 0 Spike A only (throwaway). In Phase 1 all Teamwork Graph access moves to src/graph/client.ts.
import Resolver from '@forge/resolver';
import api from '@forge/api';

const resolver = new Resolver();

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
