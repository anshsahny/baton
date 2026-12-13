// Phase 0 Spike F (throwaway): checks the bridge rovo API and opens the Baton spike agent in Rovo chat.
import React, { useEffect, useState } from 'react';
import { invoke, rovo } from '@forge/bridge';

const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const AGENT = { type: 'forge', agentName: 'Baton (spike)', agentKey: 'baton-agent' };

export default function App() {
  const [enabled, setEnabled] = useState('checking…');
  const [log, setLog] = useState([]);
  const report = async (label, data) => {
    setLog((l) => [...l, { label, data }]);
    try {
      await invoke('report', { runId: RUN_ID, label, data });
    } catch {
      /* logging only */
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const on = await rovo.isEnabled();
        setEnabled(String(on));
        await report('spikeF.rovoEnabled', { enabled: on });
      } catch (e) {
        setEnabled(`error: ${e?.message || e}`);
        await report('spikeF.rovoEnabled', { thrown: String(e?.message || e) });
      }
    })();
  }, []);

  const open = async (prompt) => {
    try {
      await rovo.open({ ...AGENT, prompt });
      await report('spikeF.rovoOpen', { ok: true, prompt });
    } catch (e) {
      await report('spikeF.rovoOpen', { ok: false, prompt, thrown: String(e?.message || e) });
    }
  };

  return (
    <div style={{ fontFamily: 'monospace', fontSize: 12, padding: 16 }}>
      <h2>Baton: Phase 0 Spike F (Rovo)</h2>
      <p>Run {RUN_ID}. rovo.isEnabled(): {enabled}</p>
      <p>
        <button onClick={() => open('Run the Baton probe for me')}>Open agent: probe me</button>{' '}
        <button onClick={() => open('What is Alana Grant working on?')}>Open agent: Alana</button>
      </p>
      {log.map((s, i) => (
        <details key={i}>
          <summary>{s.label}</summary>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(s.data, null, 2)}</pre>
        </details>
      ))}
    </div>
  );
}
