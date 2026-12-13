// Phase 0 Spike C + Spike A follow-ups (throwaway). Phase 1 replaces this with src/graph/client.ts and a real UI.
// All Teamwork Graph calls go through the resolver (Spike A showed the bridge path is incomplete).
// On load: Spike C (async consumer as user), team members, pagination with real data, baseline for the follow-ups.
// Button: two small Jira writes (explicit click = approval), then polls the graph until they show up.
import React, { useEffect, useRef, useState } from 'react';
import { invoke, requestJira, view } from '@forge/bridge';

const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const op = (name) => `Baton_${name}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FRESH_ISSUE = 'PLAT-33510'; // created by Spike B, currently assigned to Ansh
const SEEDED_ISSUE = 'MC-51'; // seeded, assigned to Alana Grant, not in the graph (Spike A)

async function twg(query, variables) {
  const t = Date.now();
  try {
    const r = await invoke('twg', { query, variables });
    const data = r.body?.data ?? null;
    const errors = r.body?.errors ?? null;
    return { ok: r.status === 200 && data != null && !(errors && errors.length), ms: Date.now() - t, requestId: r.headers?.['atl-request-id'], data, errors: errors && errors.map((e) => `${e.extensions?.classification || ''}: ${String(e.message).slice(0, 200)}`) };
  } catch (e) {
    return { ok: false, ms: Date.now() - t, thrown: String(e?.message || e) };
  }
}
const edgesOf = (r, field) => r.data?.[field]?.edges || [];
const nodesOf = (r, field) => edgesOf(r, field).map((e) => e?.node).filter(Boolean);

const userConn = (field, args, sel) => `query ${op(field)}($u: ID!, $after: String) { ${field}(userId: $u, after: $after${args ? `, ${args}` : ''}) { edges { node { __typename ${sel} } } pageInfo { hasNextPage endCursor } } }`;
const WI = '... on JiraWorkItem { id key }';

export default function App() {
  const [steps, setSteps] = useState([]);
  const [status, setStatus] = useState('running…');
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

  const jiraJson = async (path, init) => {
    const res = await requestJira(path, init);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  // Where do the two follow-up issues appear in the graph right now?
  const followUpPresence = async () => {
    const { cloudId, alanaAri, mcProjectId, fresh, seeded } = env.current;
    const ari = (id) => `ari:cloud:jira:${cloudId}:issue/${id}`;
    const alanaAssigned = await twg(userConn('atlassianUserAssignedJiraWorkItems', 'first: 25', WI), { u: alanaAri });
    const mcSpace = await twg(`query ${op('spaceItems')}($s: ID!) { jiraSpaceWorkItems(spaceAri: $s, first: 25) { edges { node { __typename ${WI} } } } }`, { s: `ari:cloud:jira:${cloudId}:project/${mcProjectId}` });
    const a = new Set(nodesOf(alanaAssigned, 'atlassianUserAssignedJiraWorkItems').map((n) => n.id));
    const s = new Set(nodesOf(mcSpace, 'jiraSpaceWorkItems').map((n) => n.id));
    return {
      freshInAlanaAssigned: a.has(ari(fresh.id)),
      seededInAlanaAssigned: a.has(ari(seeded.id)),
      seededInMcSpace: s.has(ari(seeded.id)),
      alanaAssignedCount: a.size,
      mcSpaceCount: s.size,
      errors: [alanaAssigned.errors, mcSpace.errors, alanaAssigned.thrown, mcSpace.thrown].filter(Boolean),
    };
  };

  useEffect(() => {
    (async () => {
      const ctx = await view.getContext();
      const people = (await jiraJson('/rest/api/3/users/search?maxResults=200')).body;
      const alana = people.find((u) => u.displayName === 'Alana Grant');
      const fresh = (await jiraJson(`/rest/api/3/issue/${FRESH_ISSUE}?fields=assignee,project`)).body;
      const seeded = (await jiraJson(`/rest/api/3/issue/${SEEDED_ISSUE}?fields=assignee,project,labels`)).body;
      env.current = { cloudId: ctx.cloudId, selfAri: `ari:cloud:identity::user/${ctx.accountId}`, alanaId: alana.accountId, alanaAri: `ari:cloud:identity::user/${alana.accountId}`, mcProjectId: seeded.fields.project.id, fresh, seeded };
      await add('setup', { fresh: { key: fresh.key, assignee: fresh.fields.assignee?.displayName }, seeded: { key: seeded.key, assignee: seeded.fields.assignee?.displayName, labels: seeded.fields.labels } });

      // Spike C: push an immediate and a 90 s delayed event; poll the consumer's results from KVS
      setStatus('Spike C: waiting for the consumer (up to ~4 min)…');
      const start = await invoke('spikeCStart', { runId: RUN_ID });
      await add('spikeC.pushed', start);

      // Spike A follow-ups (read-only), while Spike C runs
      const teams = await twg(userConn('atlassianUserInTeams', 'first: 25', '... on AtlassianTeam { id displayName }'), { u: env.current.selfAri });
      const teamList = nodesOf(teams, 'atlassianUserInTeams');
      const team = teamList[0];
      const tm = {};
      if (team) {
        const members = await twg(`query ${op('teamMembers')}($t: ID!) { atlassianTeamMembers(teamAri: $t, first: 25) { edges { node { __typename ... on AtlassianUser { id name } } } pageInfo { hasNextPage } } }`, { t: team.id });
        const spaces = await twg(`query ${op('teamSpaces')}($t: ID!) { spacesByAtlassianTeam(teamAri: $t, first: 25) { edges { node { __typename ... on JiraSpace { id key name } ... on ConfluenceSpace { id key name } } } } }`, { t: team.id });
        Object.assign(tm, {
          team: team.displayName,
          teamsCount: teamList.length,
          members: { ok: members.ok, count: edgesOf(members, 'atlassianTeamMembers').length, hasNextPage: members.data?.atlassianTeamMembers?.pageInfo?.hasNextPage, names: nodesOf(members, 'atlassianTeamMembers').map((n) => n.name).slice(0, 10), errors: members.errors },
          spaces: { ok: spaces.ok, count: edgesOf(spaces, 'spacesByAtlassianTeam').length, sample: nodesOf(spaces, 'spacesByAtlassianTeam').slice(0, 5), errors: spaces.errors },
        });
      } else Object.assign(tm, { teams: teams.ok, errors: teams.errors });
      await add('followup.teamMembers', tm);

      const pageLoop = { pageSize: 10, pages: 0, items: 0, unique: 0, hasNextPageAtEnd: null, errors: null, ms: [] };
      const seen = [];
      let after = null;
      while (pageLoop.pages < 30) {
        const r = await twg(userConn('atlassianUserContent', 'roles: [CREATED], since: "P3650D", first: 10', '... on ConfluencePage { id } ... on ConfluenceBlogPost { id } ... on JiraWorkItem { id }'), { u: env.current.alanaAri, after });
        pageLoop.pages++;
        pageLoop.ms.push(r.ms);
        if (!r.ok) {
          pageLoop.errors = r.errors || r.thrown;
          break;
        }
        const c = r.data.atlassianUserContent;
        c.edges.forEach((e) => seen.push(e?.node?.id));
        pageLoop.hasNextPageAtEnd = c.pageInfo.hasNextPage;
        if (!c.pageInfo.hasNextPage) break;
        after = c.pageInfo.endCursor;
      }
      pageLoop.items = seen.length;
      pageLoop.unique = new Set(seen).size;
      await add('followup.pagination', pageLoop);

      await add('followup.baseline', await followUpPresence());

      // Collect Spike C results
      let results = [];
      const t0 = Date.now();
      while (Date.now() - t0 < 240000) {
        results = await invoke('spikeCResult', { runId: RUN_ID });
        setStatus(`Spike C: ${results.length}/2 consumer events reported (${Math.round((Date.now() - t0) / 1000)} s)`);
        if (results.length >= 2) break;
        await sleep(10000);
      }
      await add('spikeC.results', results.length ? results : 'no consumer results after 4 min');
      setStatus(`Spike C ${results.length >= 2 ? 'complete' : 'incomplete'}. Follow-up button ready.`);
      setBusy(false);
    })().catch((e) => {
      add('fatal', String(e?.stack || e));
      setStatus('failed: see steps');
      setBusy(false);
    });
  }, []);

  const runFollowUps = async () => {
    setBusy(true);
    try {
      const { alanaId } = env.current;
      const assign = await jiraJson(`/rest/api/3/issue/${FRESH_ISSUE}/assignee`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId: alanaId }) });
      const label = await jiraJson(`/rest/api/3/issue/${SEEDED_ISSUE}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ update: { labels: [{ add: 'baton-spike' }] } }) });
      await add('followup.writes', { assign: assign.status, label: label.status, assignBody: assign.body, labelBody: label.body });
      const t0 = Date.now();
      const firstSeen = {};
      while (Date.now() - t0 < 10 * 60 * 1000) {
        const p = await followUpPresence();
        const sec = Math.round((Date.now() - t0) / 1000);
        for (const k of ['freshInAlanaAssigned', 'seededInAlanaAssigned', 'seededInMcSpace']) if (p[k] && firstSeen[k] == null) firstSeen[k] = sec;
        setStatus(`Follow-ups polling: ${sec} s, seen ${Object.keys(firstSeen).length}/3`);
        if (Object.keys(firstSeen).length === 3) break;
        await sleep(20000);
      }
      await add('followup.result', { pollSeconds: Math.round((Date.now() - t0) / 1000), firstSeenSeconds: firstSeen, final: await followUpPresence() });
      setStatus(`Follow-ups complete (${Object.keys(firstSeen).length}/3 seen)`);
    } catch (e) {
      await add('followup.fatal', String(e?.stack || e));
      setStatus('Follow-ups failed: see steps');
    }
    setBusy(false);
  };

  return (
    <div style={{ fontFamily: 'monospace', fontSize: 12, padding: 16 }}>
      <h2>Baton: Phase 0 Spike C + Spike A follow-ups</h2>
      <p>Run {RUN_ID}: {status} ({steps.length} steps)</p>
      <button disabled={busy} onClick={runFollowUps}>
        Follow-up writes: assign {FRESH_ISSUE} to Alana Grant, and add label baton-spike to seeded issue {SEEDED_ISSUE}; then time how fast the graph sees them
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
