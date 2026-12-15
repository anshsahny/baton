// Diagnostics: runs on open and after demo workspace changes. While demo items are still being
// indexed it checks again a few times, so the panel settles on its own.

import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiagnosticCheck, DiagnosticsResult } from '../../../../src/shared/defs';
import { invoke } from '../api';
import { errorText } from '../views/handoffs/format';
import { CheckLozenge } from './StatusLozenge';

const RECHECK_MS = 15000;
const MAX_RECHECKS = 6;

function Check({ check }: { check: DiagnosticCheck }) {
  return (
    <Box paddingBlock="space.100" style={{ borderBottom: '1px solid var(--ds-border, #091E4224)' }}>
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center">
          <Box style={{ width: 72 }}>
            <CheckLozenge status={check.status} />
          </Box>
          <Text weight="semibold">{check.title}</Text>
          <Text>{check.summary}</Text>
          {check.ms !== undefined && <Text color="color.text.subtlest">{check.ms} ms</Text>}
        </Inline>
        {check.action && (
          <Box paddingInlineStart="space.1000">
            <Text color="color.text.subtle">{check.action}</Text>
          </Box>
        )}
        {check.rows?.map((r) => (
          <Box key={r.label} paddingInlineStart="space.1000">
            <Inline space="space.100" alignBlock="center">
              <Box style={{ width: 72 }}>
                <CheckLozenge status={r.status} />
              </Box>
              <Text weight="medium">{r.label}</Text>
              <Text color="color.text.subtle">{r.detail}</Text>
            </Inline>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

export function Diagnostics({ refreshKey }: { refreshKey: number }) {
  const [result, setResult] = useState<DiagnosticsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const rechecks = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const run = useCallback(async (auto = false) => {
    clearTimeout(timer.current);
    if (!auto) rechecks.current = 0;
    setLoading(true);
    setError(null);
    try {
      const res = await invoke('runDiagnostics');
      if ('error' in res) setError(res.error);
      else {
        setResult(res);
        const indexing = res.checks.find((c) => c.id === 'indexing');
        if (indexing?.status === 'pending' && rechecks.current < MAX_RECHECKS) {
          rechecks.current++;
          timer.current = setTimeout(() => run(true), RECHECK_MS);
        }
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    run();
    return () => clearTimeout(timer.current);
  }, [run, refreshKey]);

  const counts = result?.overall.counts;
  const headline = !result
    ? ''
    : result.overall.status === 'fail'
      ? `${counts!.fail} problem${counts!.fail === 1 ? '' : 's'} found`
      : result.overall.status === 'warn'
        ? `${counts!.warn} thing${counts!.warn === 1 ? '' : 's'} to check`
        : result.overall.status === 'pending'
          ? 'Still indexing the demo workspace'
          : 'Everything Baton needs is working';

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" spread="space-between">
        <Heading size="small">Diagnostics</Heading>
        <Inline space="space.100" alignBlock="center">
          {loading && <Spinner size="small" label="Running diagnostics" />}
          <Button onClick={() => run()} isDisabled={loading}>
            Check again
          </Button>
        </Inline>
      </Inline>
      {error && <SectionMessage appearance="error">{error}</SectionMessage>}
      {result && (
        <>
          <Text as="p" color="color.text.subtle">
            {headline} · checked as {result.user} · {result.environment.toLowerCase()} · {new Date(result.ranAt).toLocaleTimeString()} · {result.totalMs} ms
          </Text>
          <Stack>
            {result.checks.map((c) => (
              <Check key={c.id} check={c} />
            ))}
          </Stack>
        </>
      )}
      {!result && !error && <Spinner label="Running diagnostics" />}
    </Stack>
  );
}
