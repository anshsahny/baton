// Phase 0 Spike D (+ the Confluence half of Spike B), throwaway.
// On load: checks every 15 s whether this Jira app can call Confluence as the user (bridge and resolver).
// Stage 1 is the Jira-only install; Claude switches the app to Jira+Confluence while this page stays open.
// Button (enabled once Confluence answers): creates one test page, then times how fast the graph sees it.
import React, { useEffect, useRef, useState } from 'react';
import { invoke, requestConfluence, view } from '@forge/bridge';

const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const op = (name) => `Baton_${name}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHECK_EVERY_MS = 15000;
const CHECK_FOR_MS = 20 * 60 * 1000;

async function bridgeSpaces() {
  try {
    const res = await requestConfluence('/wiki/api/v2/spaces?limit=25');
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text.slice(0, 500) };
    }
    return { status: res.status, body };
  } catch (e) {
    return { thrown: String(e?.message || e) };
  }
}
async function resolverSpaces() {
  try {
    return await invoke('confSpaces');
  } catch (e) {
    return { thrown: String(e?.message || e) };
  }
}
const ok = (r) => r && r.status === 200 && Array.isArray(r.body?.results);
const brief = (r) => (ok(r) ? { status: 200, spaces: r.body.results.length } : { status: r.status, thrown: r.thrown, body: r.body && JSON.stringify(r.body).slice(0, 400) });

async function twg(query, variables) {
  const r = await invoke('twg', { query, variables });
  return { ok: r.status === 200 && r.body?.data != null && !(r.body?.errors && r.body.errors.length), data: r.body?.data, errors: r.body?.errors?.map((e) => String(e.message).slice(0, 200)) };
}

export default function App() {
  const [steps, setSteps] = useState([]);
  const [status, setStatus] = useState('checking Confluence access…');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const env = useRef({});

  const add = async (label, data) => {
    setSteps((s) => [...s, { label, data }]);
    try {
      await invoke('report', { runId: RUN_ID, label, data });
    } catch (e) {
      setSteps((s) => [...s, { label: `${label} (report failed)`, data: String(e?.message || e) }]);
    }
  };

  useEffect(() => {
    (async () => {
      const ctx = await view.getContext();
      env.current = { cloudId: ctx.cloudId, selfAri: `ari:cloud:identity::user/${ctx.accountId}` };
      const t0 = Date.now();
      let last = null;
      let first = true;
      while (Date.now() - t0 < CHECK_FOR_MS) {
        const b = await bridgeSpaces();
        const r = await resolverSpaces();
        const state = JSON.stringify({ bridge: ok(b), resolver: ok(r) });
        const sec = Math.round((Date.now() - t0) / 1000);
        if (first) {
          await add('spikeD.stage1', { bridge: brief(b), resolver: brief(r), bridgeOk: ok(b), resolverOk: ok(r) });
          first = false;
        } else if (state !== last) {
          await add(`spikeD.check.${sec}s`, { bridge: brief(b), resolver: brief(r) });
        }
        last = state;
        const good = ok(r) ? r : ok(b) ? b : null;
        if (good) {
          const spaces = good.body.results;
          const target = spaces.find((s) => s.type === 'global' && s.status === 'current') || spaces[0];
          env.current.space = target;
          env.current.createVia = ok(r) ? 'resolver' : 'bridge';
          await add('spikeD.ready', { afterSeconds: sec, bridgeOk: ok(b), resolverOk: ok(r), spaces: spaces.map((s) => ({ id: s.id, key: s.key, name: s.name, type: s.type })).slice(0, 10), target: target && { id: target.id, key: target.key, name: target.name } });
          setStatus(`Confluence reachable (bridge ${ok(b) ? 'yes' : 'no'}, resolver ${ok(r) ? 'yes' : 'no'}). Ready to create a test page in "${target?.name}".`);
          setReady(true);
          return;
        }
        setStatus(`Confluence not reachable yet (${sec} s). Leave this page open; Claude is switching the app to Jira + Confluence.`);
        await sleep(CHECK_EVERY_MS);
      }
      await add('spikeD.timeout', { seconds: Math.round((Date.now() - t0) / 1000) });
      setStatus('Gave up after 20 min: Confluence never became reachable.');
    })().catch((e) => add('fatal', String(e?.stack || e)));
  }, []);

  const createPage = async () => {
    setBusy(true);
    try {
      const { space, createVia, cloudId, selfAri } = env.current;
      const title = `Baton spike D test page (${RUN_ID})`;
      const html = '<p>Created by the Baton app during Phase 0 Spike D. Safe to delete.</p>';
      let res;
      if (createVia === 'resolver') res = await invoke('confCreatePage', { spaceId: space.id, title, html });
      else {
        const r = await requestConfluence('/wiki/api/v2/pages', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ spaceId: space.id, status: 'current', title, body: { representation: 'storage', value: html } }) });
        res = { status: r.status, body: await r.json() };
      }
      const pageId = res.body?.id;
      await add('spikeD.created', { via: createVia, status: res.status, pageId, space: space.key, webui: res.body?._links?.webui, error: pageId ? undefined : JSON.stringify(res.body || res.thrown).slice(0, 600) });
      if (!pageId) throw new Error('page not created');

      // Spike B, Confluence half: how fast does the graph see the new page?
      const pageAri = `ari:cloud:confluence:${cloudId}:page/${pageId}`;
      const t0 = Date.now();
      const seen = {};
      while (Date.now() - t0 < 10 * 60 * 1000) {
        const content = await twg(`query ${op('newContent')}($u: ID!) { atlassianUserContent(userId: $u, roles: [CREATED], since: "P1D", first: 25) { edges { node { __typename ... on ConfluencePage { id } } } } }`, { u: selfAri });
        const creator = await twg(`query ${op('pageCreator')}($id: ID!) { confluencePageCreator(id: $id, first: 5) { edges { node { __typename ... on AtlassianUser { id } } } } }`, { id: pageAri });
        const contrib = await twg(`query ${op('pageContributors')}($id: ID!) { confluencePageContributors(id: $id, first: 5) { edges { node { __typename ... on AtlassianUser { id } } } } }`, { id: pageAri });
        const sec = Math.round((Date.now() - t0) / 1000);
        const now = {
          inMyCreatedContent: (content.data?.atlassianUserContent?.edges || []).some((e) => e?.node?.id === pageAri),
          creatorIsMe: (creator.data?.confluencePageCreator?.edges || []).some((e) => e?.node?.id === selfAri),
          contributorIsMe: (contrib.data?.confluencePageContributors?.edges || []).some((e) => e?.node?.id === selfAri),
        };
        for (const [k, v] of Object.entries(now)) if (v && seen[k] == null) seen[k] = sec;
        setStatus(`Polling the graph for the new page: ${sec} s, seen ${Object.keys(seen).length}/3`);
        if (Object.keys(seen).length === 3) break;
        if (sec > 0 && [content, creator, contrib].some((x) => !x.ok)) await add(`spikeB.conf.errors.${sec}s`, { content: content.errors, creator: creator.errors, contrib: contrib.errors });
        await sleep(10000);
      }
      await add('spikeB.conf.result', { pageAri, pollSeconds: Math.round((Date.now() - t0) / 1000), firstSeenSeconds: seen });
      setStatus(`Done: page created via ${createVia}; graph saw ${Object.keys(seen).length}/3 signals.`);
    } catch (e) {
      await add('spikeD.fatal', String(e?.stack || e));
      setStatus('Failed: see steps');
    }
    setBusy(false);
  };

  return (
    <div style={{ fontFamily: 'monospace', fontSize: 12, padding: 16 }}>
      <h2>Baton: Phase 0 Spike D (Confluence from the Jira app)</h2>
      <p>Run {RUN_ID}: {status}</p>
      <button disabled={!ready || busy} onClick={createPage}>
        Create 1 test page in Confluence ({env.current.space ? `space "${env.current.space.name}"` : 'waiting for access'}) and time how fast the graph sees it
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
