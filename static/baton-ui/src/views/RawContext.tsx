// Dev-only: shows the normalised context Baton gathers for a person, with per-query diagnostics.

import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import Textfield from '@atlaskit/textfield';
import { useState } from 'react';
import type { QueryStat, RawContextResult } from '../../../../src/shared/defs';
import { invoke } from '../api';

const DIAGNOSIS: Record<QueryStat['diagnosis'], { text: string; appearance: 'success' | 'default' | 'moved' | 'removed' }> = {
  'has-data': { text: 'data', appearance: 'success' },
  empty: { text: 'empty', appearance: 'default' },
  'empty-missing-scope': { text: 'missing scope', appearance: 'moved' },
  failed: { text: 'failed', appearance: 'removed' },
};

const fmtTypes = (counts: Record<string, number>) =>
  Object.entries(counts)
    .map(([t, n]) => `${t} ${n}`)
    .join(', ') || '—';

function StatsTable({ stats }: { stats: QueryStat[] }) {
  return (
    <DynamicTable
      head={{
        cells: [
          { key: 'q', content: 'Query' },
          { key: 'd', content: 'Result' },
          { key: 'n', content: 'Nodes' },
          { key: 't', content: 'By type' },
          { key: 'p', content: 'Pages' },
          { key: 'ms', content: 'ms' },
          { key: 'e', content: 'Detail' },
        ],
      }}
      rows={stats.map((s) => ({
        key: s.queryId,
        cells: [
          {
            key: 'q',
            content: (
              <Stack>
                <Text>{s.label}</Text>
                <Text size="small" color="color.text.subtle">
                  {s.field}
                </Text>
              </Stack>
            ),
          },
          { key: 'd', content: <Lozenge appearance={DIAGNOSIS[s.diagnosis].appearance}>{DIAGNOSIS[s.diagnosis].text}</Lozenge> },
          { key: 'n', content: `${s.nodes}${s.hasMore ? '+' : ''}` },
          { key: 't', content: fmtTypes(s.typeCounts) },
          { key: 'p', content: s.pages },
          { key: 'ms', content: s.ms },
          {
            key: 'e',
            content: (
              <Text size="small" color="color.text.subtle">
                {s.error ? `${s.error.kind}: ${s.error.message}` : s.missingScopes.length ? `needs ${s.missingScopes.join(', ')}` : (s.requestIds[0] ?? '')}
              </Text>
            ),
          },
        ],
      }))}
    />
  );
}

function ItemsTable({ result }: { result: RawContextResult }) {
  return (
    <DynamicTable
      rowsPerPage={25}
      head={{
        cells: [
          { key: 'title', content: 'Item', isSortable: true },
          { key: 'type', content: 'Type', isSortable: true },
          { key: 'status', content: 'Status' },
          { key: 'rel', content: 'Relationship' },
          { key: 'src', content: 'Sources' },
        ],
      }}
      rows={result.items.map((item) => ({
        key: item.id,
        cells: [
          {
            key: item.title,
            content: item.url ? (
              <a href={item.url} target="_blank" rel="noreferrer">
                {item.key ? `${item.key} ` : ''}
                {item.title}
              </a>
            ) : (
              item.title
            ),
          },
          { key: item.type, content: item.type },
          { key: 'status', content: item.status ?? '' },
          { key: 'rel', content: item.relationships.join(', ') },
          { key: 'src', content: item.sources.length },
        ],
      }))}
    />
  );
}

export function RawContextView() {
  const [person, setPerson] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RawContextResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await invoke('getRawContext', { person });
      if ('error' in r) {
        setError(r.error);
        setResult(null);
      } else setResult(r);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const dump = async (what: 'schema' | 'fixtures') => {
    setSnapshot('Working…');
    try {
      const r = what === 'schema' ? await invoke('devSnapshotSchema') : await invoke('devRecordFixtures', { person });
      setSnapshot(r.ok ? `Logged ${what}: ${r.bytes} bytes in ${r.chunks} chunks (run ${r.runId}).` : `Failed: ${r.error}`);
    } catch (e) {
      setSnapshot(`Failed: ${String(e)}`);
    }
  };

  const byType: Record<string, number> = {};
  for (const item of result?.items ?? []) byType[item.type] = (byType[item.type] ?? 0) + 1;
  const queriesWithData = result?.stats.filter((s) => s.diagnosis === 'has-data').length ?? 0;

  return (
    <Stack space="space.300">
      <SectionMessage appearance="warning" title="Development tool">
        <Text as="p">Shows what Baton can see through the Teamwork Graph, as you. Hidden in production.</Text>
      </SectionMessage>
      <Inline space="space.100" alignBlock="end">
        <Textfield
          aria-label="Person"
          placeholder="Name or email (empty = you)"
          value={person}
          onChange={(e) => setPerson((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === 'Enter' && void load()}
          width="large"
        />
        <Button appearance="primary" onClick={() => void load()} isLoading={loading}>
          Load context
        </Button>
        <Button onClick={() => void dump('schema')}>Snapshot schema to logs</Button>
        <Button onClick={() => void dump('fixtures')}>Record fixtures to logs</Button>
      </Inline>
      {snapshot && <Text color="color.text.subtle">{snapshot}</Text>}
      {error && (
        <SectionMessage appearance="error" title="Couldn't load context">
          <Text as="p">{error}</Text>
        </SectionMessage>
      )}
      {result && (
        <Stack space="space.200">
          <Heading size="small">
            {result.subject.displayName}
            {result.subject.isSelf ? ' (you)' : ''}: {result.items.length} items from {queriesWithData} of {result.stats.length} queries, {result.totalMs} ms
          </Heading>
          <Text color="color.text.subtle">
            By type: {fmtTypes(byType)}
            {Object.keys(result.skipped).length ? ` · Not normalised yet: ${fmtTypes(result.skipped)}` : ''}
          </Text>
          <StatsTable stats={result.stats} />
          <ItemsTable result={result} />
        </Stack>
      )}
    </Stack>
  );
}
