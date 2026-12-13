// Phase 0 Spike A round 3 + Spike B (throwaway). Phase 1 replaces this with src/graph/client.ts.
// On load: diagnoses why Jira work items come back empty, and re-checks any earlier Spike B issues.
// Button: creates 3 labelled test issues (explicit click = approval) and polls the graph until they appear.
import React, { useEffect, useRef, useState } from 'react';
import { invoke, requestTeamworkGraph, requestJira, view } from '@forge/bridge';

const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const op = (name) => `Baton_${name}`; // validated: [company>=3]_[operation>=4], max 100
const SPIKE_LABEL = 'baton-spike';
const SPIKE_PROJECT = 'PLAT';
const POLL_MS = 20000;
const POLL_MAX_MS = 20 * 60 * 1000;

const isOk = (r) => !!r && !r.thrown && r.data != null && !(r.errors && r.errors.length);

async function viaBridge(query, variables) {
  const t = Date.now();
  try {
    const r = await requestTeamworkGraph(query, variables);
    return { via: 'bridge', ms: Date.now() - t, data: r?.data ?? null, errors: r?.errors ?? null };
  } catch (e) {
    return { via: 'bridge', ms: Date.now() - t, thrown: String(e?.message || e) };
  }
}
async function viaResolver(query, variables) {
  const t = Date.now();
  try {
    const r = await invoke('twg', { query, variables });
    return { via: 'resolver', ms: Date.now() - t, status: r.status, requestId: r.headers?.['atl-request-id'], data: r.body?.data ?? null, errors: r.body?.errors ?? null, raw: r.body?.raw };
  } catch (e) {
    return { via: 'resolver', ms: Date.now() - t, thrown: String(e?.message || e) };
  }
}

const unwrap = (t) => {
  while (t && (t.kind === 'NON_NULL' || t.kind === 'LIST')) t = t.ofType;
  return t;
};
const TYPE_REF = 'kind name ofType { kind name ofType { kind name ofType { kind name } } }';
const SCHEMA_QUERY = `query ${op('schemaTypes')} { __schema { types { name kind possibleTypes { name }
  fields { name args { name defaultValue type { ${TYPE_REF} } } type { ${TYPE_REF} } } } } }`;
const ID_FIELDS = ['id', 'key', 'summary', 'title', 'displayName', 'name', 'accountId'];

// Scalar identity fields only (depth 0): avoids FieldsConflict across union members.
function idSel(types, typeName) {
  const T = types[typeName];
  if (!T) return '__typename';
  if (T.kind === 'UNION' || T.kind === 'INTERFACE') return `__typename ${(T.possibleTypes || []).map((p) => `... on ${p.name} { ${idSel(types, p.name)} }`).join(' ')}`;
  const parts = ['__typename'];
  for (const f of T.fields || []) {
    const u = unwrap(f.type);
    if (ID_FIELDS.includes(f.name) && u && (u.kind === 'SCALAR' || u.kind === 'ENUM') && !(f.args || []).length) parts.push(f.name);
  }
  return parts.join(' ');
}
function nodeTypeOf(types, field) {
  const f = types.Query.fields.find((x) => x.name === field);
  const conn = types[unwrap(f.type).name];
  const edge = types[unwrap(conn.fields.find((x) => x.name === 'edges').type).name];
  return unwrap(edge.fields.find((x) => x.name === 'node').type).name;
}

function collect(obj, out = []) {
  if (Array.isArray(obj)) obj.forEach((x) => collect(x, out));
  else if (obj && typeof obj === 'object') {
    if (obj.__typename && typeof obj.id === 'string') out.push(obj);
    Object.values(obj).forEach((v) => collect(v, out));
  }
  return out;
}
const errs = (r) => (r.errors ? [...new Set(r.errors.map((e) => `${e.extensions?.classification || ''}: ${String(e.message).slice(0, 200)}`))] : null);
function brief(r, field) {
  const conn = field && r.data ? r.data[field] : null;
  const objs = collect(conn ?? r.data);
  return { via: r.via, ok: isOk(r), ms: r.ms, requestId: r.requestId, count: conn?.edges ? conn.edges.length : undefined, hasNextPage: conn?.pageInfo?.hasNextPage, types: [...new Set(objs.map((o) => o.__typename))], ids: objs.map((o) => o.id), errors: errs(r), thrown: r.thrown, raw: r.raw };
}

async function jql(jqlText, fields, max) {
  const res = await requestJira(`/rest/api/3/search/jql?jql=${encodeURIComponent(jqlText)}&fields=${fields}&maxResults=${max}`);
  const j = await res.json();
  return (j.issues || []).map((i) => ({ id: i.id, key: i.key, projectId: i.fields?.project?.id, projectKey: i.fields?.project?.key, updated: i.fields?.updated, created: i.fields?.created }));
}

export default function App() {
  const [steps, setSteps] = useState([]);
  const [status, setStatus] = useState('running diagnostics…');
  const [busy, setBusy] = useState(true);
  const env = useRef(null);

  const add = async (label, data) => {
    setSteps((s) => [...s, { label, data }]);
    try {
      await invoke('report', { runId: RUN_ID, label, data });
    } catch (e) {
      setSteps((s) => [...s, { label: `${label} (report failed)`, data: String(e?.message || e) }]);
    }
  };

  // Is each issue visible in the graph, by each lookup method?
  const presence = async (issues) => {
    const { types, cloudId, selfAri } = env.current;
    const ari = (id) => `ari:cloud:jira:${cloudId}:issue/${id}`;
    const objT = unwrap(types.Query.fields.find((f) => f.name === 'objects').type).name;
    const objQ = `query ${op('objectsLookup')}($ids: [ID!]!) { objects(ids: $ids) { ${idSel(types, objT)} } }`;
    const o = await viaBridge(objQ, { ids: issues.map((i) => ari(i.id)) });
    const objIds = new Set(collect(o.data).map((x) => x.id));
    const userQ = (field, args) => `query ${op(`${field}Ids`)}($u: ID!) { ${field}(userId: $u, ${args}) { edges { node { ${idSel(types, nodeTypeOf(types, field))} } } pageInfo { hasNextPage } } }`;
    const a = await viaBridge(userQ('atlassianUserAssignedJiraWorkItems', 'first: 25'), { u: selfAri });
    const w = await viaBridge(userQ('atlassianUserWorkItems', 'first: 25, since: "P7D"'), { u: selfAri });
    const sIds = new Set();
    for (const pid of [...new Set(issues.map((i) => i.projectId))]) {
      const s = await viaBridge(`query ${op('spaceItemsIds')}($s: ID!) { jiraSpaceWorkItems(spaceAri: $s, first: 25) { edges { node { ${idSel(types, nodeTypeOf(types, 'jiraSpaceWorkItems'))} } } } }`, { s: `ari:cloud:jira:${cloudId}:project/${pid}` });
      collect(s.data).forEach((x) => sIds.add(x.id));
    }
    const aIds = new Set(collect(a.data).map((x) => x.id));
    const wIds = new Set(collect(w.data).map((x) => x.id));
    return issues.map((i) => ({ key: i.key, objects: objIds.has(ari(i.id)), assignedToSelf: aIds.has(ari(i.id)), workItemsSelf: wIds.has(ari(i.id)), spaceItems: sIds.has(ari(i.id)) }));
  };

  useEffect(() => {
    (async () => {
      const ctx = await view.getContext();
      const sch = await viaBridge(SCHEMA_QUERY);
      const types = Object.fromEntries((sch.data?.__schema?.types || []).map((t) => [t.name, t]));
      env.current = { types, cloudId: ctx.cloudId, accountId: ctx.accountId, selfAri: `ari:cloud:identity::user/${ctx.accountId}` };
      const { cloudId } = env.current;
      const ari = (id) => `ari:cloud:jira:${cloudId}:issue/${id}`;
      const qf = types.Query.fields.map((f) => f.name);
      await add('schema', { ok: isOk(sch), queryFields: qf.length, hasJiraWorkItemField: qf.includes('jiraWorkItem'), objectsType: unwrap(types.Query.fields.find((f) => f.name === 'objects').type).name });

      // 1. Known issues from Jira (ground truth): Alana's 5 most recently updated assigned issues
      const people = await (await requestJira('/rest/api/3/users/search?maxResults=200')).json();
      const alana = people.find((u) => u.displayName === 'Alana Grant');
      const sample = await jql(`assignee = "${alana.accountId}" ORDER BY updated DESC`, 'project,updated,created', 5);
      await add('jira.sample', sample);
      const ids = sample.map((i) => ari(i.id));

      // 2. Direct lookup by ARI (is the object in the graph at all?)
      const objT = unwrap(types.Query.fields.find((f) => f.name === 'objects').type).name;
      const objQ = `query ${op('objectsLookup')}($ids: [ID!]!) { objects(ids: $ids) { ${idSel(types, objT)} } }`;
      await add('objects.lookup', { query: objQ, bridge: brief(await viaBridge(objQ, { ids })), resolver: brief(await viaResolver(objQ, { ids })) });

      // 3. Curated person queries for Alana, id-level selection, both paths
      const u = `ari:cloud:identity::user/${alana.accountId}`;
      const curated = {};
      for (const [label, field, args] of [
        ['assigned', 'atlassianUserAssignedJiraWorkItems', 'first: 25'],
        ['workItemsAssigned10y', 'atlassianUserWorkItems', 'roles: [ASSIGNED], since: "P3650D", first: 25'],
        ['workItemsAll90d', 'atlassianUserWorkItems', 'first: 25'],
        ['reported', 'atlassianUserReportedJiraWorkItems', 'first: 25'],
        ['workQuery', 'atlassianUserWorkQuery', 'first: 25'],
        ['contentCreated10y', 'atlassianUserContent', 'roles: [CREATED], since: "P3650D", first: 25'],
      ]) {
        const q = `query ${op(`${field}Ids`)}($u: ID!) { ${field}(userId: $u, ${args}) { edges { node { ${idSel(types, nodeTypeOf(types, field))} } } pageInfo { hasNextPage } } }`;
        curated[label] = { bridge: brief(await viaBridge(q, { u }), field), resolver: brief(await viaResolver(q, { u }), field) };
        delete curated[label].bridge.ids;
        delete curated[label].resolver.ids;
      }
      await add('curated.alana', curated);

      // 4. Object-centric Jira queries (now with read:graph:project:jira)
      const objc = {};
      for (const pid of [...new Set(sample.map((i) => i.projectId))].slice(0, 3)) {
        const q = `query ${op('spaceItemsIds')}($s: ID!) { jiraSpaceWorkItems(spaceAri: $s, first: 25) { edges { node { ${idSel(types, nodeTypeOf(types, 'jiraSpaceWorkItems'))} } } pageInfo { hasNextPage } } }`;
        const b = brief(await viaBridge(q, { s: `ari:cloud:jira:${cloudId}:project/${pid}` }), 'jiraSpaceWorkItems');
        delete b.ids;
        objc[`space.${pid}`] = b;
      }
      if (ids[0]) {
        const q = `query ${op('hierarchyIds')}($id: ID!) { jiraWorkItemHierarchy(id: $id, first: 25) { edges { node { ${idSel(types, nodeTypeOf(types, 'jiraWorkItemHierarchy'))} } } } }`;
        objc.hierarchy = brief(await viaBridge(q, { id: ids[0] }), 'jiraWorkItemHierarchy');
      }
      const rv = `query ${op('recentlyViewedIds')}($u: ID!) { atlassianUserRecentlyViewed(userId: $u, since: "P30D", first: 25) { edges { node { ${idSel(types, nodeTypeOf(types, 'atlassianUserRecentlyViewed'))} } } } }`;
      const rvr = brief(await viaBridge(rv, { u: env.current.selfAri }), 'atlassianUserRecentlyViewed');
      delete rvr.ids;
      objc.recentlyViewedSelf = rvr;
      await add('objects.centric', objc);

      // 5. Re-check issues created by earlier Spike B runs
      const earlier = await jql(`labels = ${SPIKE_LABEL} ORDER BY created ASC`, 'project,created', 20);
      if (earlier.length) {
        const pres = await presence(earlier);
        await add('spikeB.recheck', earlier.map((i, n) => ({ ...pres[n], ageMin: Math.round((Date.now() - Date.parse(i.created)) / 60000) })));
      } else await add('spikeB.recheck', 'no earlier spike issues');

      await add('diagnostics.done', { runId: RUN_ID });
      setStatus('diagnostics complete');
      setBusy(false);
    })().catch((e) => {
      add('fatal', String(e?.stack || e));
      setStatus('failed: see steps');
      setBusy(false);
    });
  }, []);

  const runSpikeB = async () => {
    setBusy(true);
    try {
      const { accountId } = env.current;
      const meta = await (await requestJira(`/rest/api/3/issue/createmeta/${SPIKE_PROJECT}/issuetypes`)).json();
      const issueTypes = meta.issueTypes || meta.values || [];
      const it = issueTypes.find((t) => t.name === 'Task' && !t.subtask) || issueTypes.find((t) => !t.subtask);
      const created = [];
      for (let n = 1; n <= 3; n++) {
        const body = { fields: { project: { key: SPIKE_PROJECT }, issuetype: { id: it.id }, summary: `Baton spike B freshness test ${n}/3 (${RUN_ID})`, labels: [SPIKE_LABEL], assignee: { accountId } } };
        const res = await requestJira('/rest/api/3/issue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await res.json();
        created.push({ status: res.status, id: j.id, key: j.key, errors: j.errors || j.errorMessages, createdAt: Date.now() });
      }
      await add('spikeB.created', { project: SPIKE_PROJECT, issueType: it?.name, created });
      const ok = created.filter((c) => c.id);
      if (!ok.length) throw new Error('no issues created');
      const projectId = (await jql(`key = ${ok[0].key}`, 'project', 1))[0]?.projectId;
      const issues = ok.map((c) => ({ ...c, projectId }));
      const t0 = Math.min(...issues.map((i) => i.createdAt));
      const firstSeen = {};
      while (Date.now() - t0 < POLL_MAX_MS) {
        const pres = await presence(issues);
        const sec = Math.round((Date.now() - t0) / 1000);
        let changed = false;
        for (const p of pres) for (const m of ['objects', 'assignedToSelf', 'workItemsSelf', 'spaceItems']) {
          const k = `${p.key}.${m}`;
          if (p[m] && firstSeen[k] == null) {
            firstSeen[k] = sec;
            changed = true;
          }
        }
        setStatus(`Spike B polling: ${sec}s, seen ${Object.keys(firstSeen).length}/12`);
        if (changed) await add(`spikeB.seen.${sec}s`, firstSeen);
        if (Object.keys(firstSeen).length === 12) break;
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
      await add('spikeB.result', { pollSeconds: Math.round((Date.now() - t0) / 1000), firstSeenSeconds: firstSeen });
      setStatus(`Spike B complete (${Object.keys(firstSeen).length}/12 seen)`);
    } catch (e) {
      await add('spikeB.fatal', String(e?.stack || e));
      setStatus('Spike B failed: see steps');
    }
    setBusy(false);
  };

  return (
    <div style={{ fontFamily: 'monospace', fontSize: 12, padding: 16 }}>
      <h2>Baton: Phase 0 Spike A round 3 + Spike B</h2>
      <p>Run {RUN_ID}: {status} ({steps.length} steps)</p>
      <button disabled={busy} onClick={runSpikeB}>
        Spike B: create 3 test issues in {SPIKE_PROJECT} (label {SPIKE_LABEL}, assigned to me) and time how fast the graph sees them
      </button>
      {steps.map((s, i) => (
        <details key={i}>
          <summary>{s.label}</summary>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(s.data, null, 2)}</pre>
        </details>
      ))}
    </div>
  );
}
