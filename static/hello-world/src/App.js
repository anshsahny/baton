// Phase 0 Spike E (throwaway): Forge LLM round trips from a resolver and from the async consumer.
// Nothing runs until the button is clicked (Forge LLM usage is billed, no free allowance).
import React, { useState } from 'react';
import { invoke } from '@forge/bridge';

const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const HAIKU = 'claude-haiku-5-5';
const SONNET = 'claude-sonnet-5-5';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default function App() {
  const [steps, setSteps] = useState([]);
  const [status, setStatus] = useState('idle: click the button to run Spike E');
  const [busy, setBusy] = useState(false);

  const add = async (label, data) => {
    setSteps((s) => [...s, { label, data }]);
    try {
      await invoke('report', { runId: RUN_ID, label, data });
    } catch (e) {
      setSteps((s) => [...s, { label: `${label} (report failed)`, data: String(e?.message || e) }]);
    }
  };
  const call = async (label, fn) => {
    setStatus(`running ${label}…`);
    const t = Date.now();
    try {
      const r = await fn();
      await add(label, { roundTripMs: Date.now() - t, ...r });
    } catch (e) {
      await add(label, { roundTripMs: Date.now() - t, thrown: String(e?.message || e) });
    }
  };

  const run = async () => {
    setBusy(true);
    await call('llm.list', () => invoke('llmList'));
    await call('resolver.ping.haiku', () => invoke('llmTask', { task: 'ping', model: HAIKU }));
    await call('resolver.extract.haiku', () => invoke('llmTask', { task: 'extract', model: HAIKU }));
    await call('resolver.extract.sonnet', () => invoke('llmTask', { task: 'extract', model: SONNET }));
    // Same Sonnet extraction inside the async consumer (closes the Spike C workaround)
    await call('consumer.pushed', () => invoke('llmConsumerStart', { runId: RUN_ID, task: 'extract', model: SONNET }));
    const t0 = Date.now();
    let results = [];
    while (Date.now() - t0 < 5 * 60 * 1000) {
      results = await invoke('kvsPrefix', { prefix: `spikeE:${RUN_ID}:consumer:` });
      setStatus(`waiting for the consumer (${Math.round((Date.now() - t0) / 1000)} s)…`);
      if (results.length) break;
      await sleep(5000);
    }
    await add('consumer.extract.sonnet', results.length ? { pushToResultSeconds: Math.round((Date.now() - t0) / 1000), ...results[0] } : 'no consumer result after 5 min');
    setStatus('Spike E complete');
    setBusy(false);
  };

  return (
    <div style={{ fontFamily: 'monospace', fontSize: 12, padding: 16 }}>
      <h2>Baton: Phase 0 Spike E (Forge LLM)</h2>
      <p>Run {RUN_ID}: {status}</p>
      <button disabled={busy} onClick={run}>
        Run Spike E: 5 LLM calls (Haiku 5.5 and Sonnet 5.5, about 5k tokens each; estimated total under $0.10)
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
