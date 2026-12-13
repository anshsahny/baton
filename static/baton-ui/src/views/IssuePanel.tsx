// The Baton panel on a Handoff work item (only offered on work items with the `baton-handoff` property).
// The person who ran the handoff sees what didn't finish and can open it in Baton; everyone else sees
// the outcome and the items handed to them, which the work item's description already shows them.

import Button from '@atlaskit/button/new';
import Lozenge from '@atlaskit/lozenge';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import { token } from '@atlaskit/tokens';
import { router } from '@forge/bridge';
import { useEffect, useState } from 'react';
import type { HandoffPanel } from '../../../../src/shared/defs';
import { invoke } from '../api';
import { ProductLink, Skeleton } from './handoffs/bits';
import { errorText, formatDay, formatTime, plural, REASON_LABEL } from './handoffs/format';

const GLOBAL_PAGE_KEY = 'baton-page';

export function IssuePanelView() {
  const [panel, setPanel] = useState<HandoffPanel | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke('getHandoffPanel').then(
      (r) => ('error' in r ? setError(r.error) : setPanel(r)),
      (e: unknown) => setError(errorText(e)),
    );
  }, []);

  if (error || panel?.kind === 'error') return <Note>{`Baton couldn’t load this handoff: ${error ?? (panel as { message: string }).message}`}</Note>;
  if (!panel)
    return (
      <Box padding="space.100">
        <Stack space="space.100">
          <Skeleton width="60%" />
          <Skeleton width="40%" />
        </Stack>
      </Box>
    );
  if (panel.kind === 'none') return <Note>This work item isn’t tracking a Baton handoff.</Note>;
  if (panel.kind === 'missing') return <Note>The handoff this work item tracked is no longer in Baton.</Note>;

  const p = panel;
  const c = p.counts;
  const state = p.state === 'running' ? { text: 'Handing over', appearance: 'inprogress' as const } : p.state === 'done' ? { text: 'Handed over', appearance: 'success' as const } : { text: `${plural(c.failed, 'step')} not done`, appearance: 'moved' as const };
  const meta = [REASON_LABEL[p.reason], p.lastDay && `last day ${formatDay(p.lastDay)}`, p.finishedAt && `handed over ${formatTime(p.finishedAt)} by ${p.by.name}`].filter(Boolean).join(' · ');

  return (
    <Box padding="space.100">
      <Stack space="space.200">
        <Stack space="space.050">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text weight="semibold">{p.subject.name}’s handoff</Text>
            <Lozenge appearance={state.appearance}>{state.text}</Lozenge>
          </Inline>
          <Text size="small" color="color.text.subtle">
            {meta}
          </Text>
        </Stack>

        <Text>
          {[c.reassigned && `${plural(c.reassigned, 'work item')} reassigned`, c.people && `${plural(c.people, 'person', 'people')} taking over`, c.commented && `${plural(c.commented, 'comment')} with context`, c.unowned && `${c.unowned} still need${c.unowned === 1 ? 's' : ''} an owner`].filter(Boolean).join(' · ') || 'Nothing has changed yet.'}
        </Text>

        {p.page && (
          <Text>
            Handover page: <ProductLink target={{ url: p.page.url }}>{p.page.title}</ProductLink>
          </Text>
        )}

        {p.yours.length > 0 && (
          <Stack space="space.075">
            <Text weight="semibold">Handed to you ({p.yours.length})</Text>
            <Box as="ul" style={{ margin: 0, paddingInlineStart: token('space.250') }}>
              {p.yours.map((i, n) => (
                <li key={n}>
                  <Text>
                    {i.key ? '' : `${i.typeLabel}: `}
                    <ProductLink target={{ url: i.url, key: i.key }}>{i.key ? `${i.key} ${i.title}` : i.title}</ProductLink>
                  </Text>
                </li>
              ))}
            </Box>
          </Stack>
        )}

        {p.own && p.failed.length > 0 && (
          <Stack space="space.075">
            <Text weight="semibold" color="color.text.danger">
              Not done ({p.failed.length})
            </Text>
            <Box as="ul" style={{ margin: 0, paddingInlineStart: token('space.250') }}>
              {p.failed.map((f, n) => (
                <li key={n}>
                  <Text size="small">
                    {f.key ? `${f.key} ` : ''}
                    {f.title}: {f.error}
                  </Text>
                </li>
              ))}
            </Box>
          </Stack>
        )}

        {p.own && (
          <Box>
            <Button appearance={p.state === 'partial' ? 'primary' : 'default'} onClick={() => void router.navigate({ target: 'module', moduleKey: GLOBAL_PAGE_KEY, path: `/handoffs/${p.id}` })}>
              {p.state === 'partial' ? 'Open in Baton to retry' : 'Open in Baton'}
            </Button>
          </Box>
        )}
      </Stack>
    </Box>
  );
}

function Note({ children }: { children: string }) {
  return (
    <Box padding="space.100">
      <Text as="p" color="color.text.subtle">
        {children}
      </Text>
    </Box>
  );
}
