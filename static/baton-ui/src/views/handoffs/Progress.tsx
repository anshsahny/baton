// Live progress while Baton gathers (one resolver call per source) and builds the pack.

import Heading from '@atlaskit/heading';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import ProgressBar from '@atlaskit/progress-bar';
import Spinner from '@atlaskit/spinner';
import { token } from '@atlaskit/tokens';
import type { HandoffView } from '../../../../../src/shared/defs';
import { firstName, GATHER_STEPS } from '../../core';
import { Card, ScreenReaderOnly } from './bits';
import { CheckCircleIcon, ErrorIcon } from '../../icons';

type RowState = 'waiting' | 'running' | 'done' | 'failed';

const label = (id: string) => GATHER_STEPS.find((s) => s.id === id)?.label ?? id;

export function GatherProgress({ h }: { h: HandoffView }) {
  const running = h.status === 'gathering' ? h.steps.find((s) => s.status === 'pending')?.id : undefined;
  const rows: Array<{ id: string; label: string; state: RowState; detail?: string; ms?: number }> = [
    ...h.steps.map((s) => ({
      id: s.id,
      label: label(s.id),
      state: (s.status === 'done' ? 'done' : s.status === 'failed' ? 'failed' : s.id === running ? 'running' : 'waiting') as RowState,
      detail: s.summary ?? s.error,
      ms: s.ms,
    })),
    { id: 'analyse', label: 'Suggesting successors and finding risks', state: h.status === 'analysing' ? 'running' : 'waiting' },
  ];
  const done = rows.filter((r) => r.state === 'done' || r.state === 'failed').length;
  const last = [...rows].reverse().find((r) => r.state === 'done' || r.state === 'failed');
  const now = rows.find((r) => r.state === 'running');

  return (
    <Box style={{ maxWidth: 720 }}>
      <Card>
        <Stack space="space.300">
          <Stack space="space.100">
            <Heading size="medium" as="h2">
              Gathering {firstName(h.subject.name)}’s work
            </Heading>
            <Text color="color.text.subtle">Baton reads each source as you, so the pack only shows what you can see. This usually takes under a minute; you can leave this page and come back.</Text>
          </Stack>
          <ProgressBar value={done / rows.length} ariaLabel={`${done} of ${rows.length} steps done`} />
          <Box as="ol" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            <Stack space="space.200">
              {rows.map((r) => (
                <Box as="li" key={r.id}>
                  <Inline space="space.150" alignBlock="start">
                    <StateIcon state={r.state} />
                    <Stack space="space.025" grow="fill">
                      <Text weight={r.state === 'running' ? 'semibold' : 'regular'} color={r.state === 'waiting' ? 'color.text.subtlest' : 'color.text'}>
                        {r.label}
                      </Text>
                      {r.detail && (
                        <Text size="small" color={r.state === 'failed' ? 'color.text.danger' : 'color.text.subtle'}>
                          {r.detail}
                        </Text>
                      )}
                    </Stack>
                    {r.ms !== undefined && (
                      <span style={{ whiteSpace: 'nowrap' }}>
                        <Text size="small" color="color.text.subtlest">
                          {(r.ms / 1000).toFixed(1)} s
                        </Text>
                      </span>
                    )}
                  </Inline>
                </Box>
              ))}
            </Stack>
          </Box>
          <div aria-live="polite" aria-atomic="true">
            <ScreenReaderOnly>
              {last ? `${last.label}: ${last.state === 'failed' ? 'failed' : 'done'}. ` : ''}
              {now ? `Now: ${now.label}.` : ''}
            </ScreenReaderOnly>
          </div>
        </Stack>
      </Card>
    </Box>
  );
}

function StateIcon({ state }: { state: RowState }) {
  const box = { width: 16, height: 20, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } as const;
  if (state === 'done')
    return (
      <span style={box}>
        <CheckCircleIcon label="Done" color={token('color.icon.success')} />
      </span>
    );
  if (state === 'failed')
    return (
      <span style={box}>
        <ErrorIcon label="Failed" color={token('color.icon.danger')} />
      </span>
    );
  if (state === 'running')
    return (
      <span style={box}>
        <Spinner size="small" label="In progress" />
      </span>
    );
  return (
    <span style={box} aria-label="Waiting" role="img">
      <span style={{ width: 12, height: 12, borderRadius: '50%', border: `${token('border.width.selected')} solid ${token('color.border')}` }} />
    </span>
  );
}
