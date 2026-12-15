import Button from '@atlaskit/button/new';
import EmptyState from '@atlaskit/empty-state';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { Box, Inline, Pressable, Stack, Text, xcss } from '@atlaskit/primitives';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import { token } from '@atlaskit/tokens';
import { useCallback, useEffect, useState } from 'react';
import type { HandoffView } from '../../../../../src/shared/defs';
import { invoke } from '../../api';
import { Initials, Skeleton } from './bits';
import { errorText, formatDay, formatWhen, plural, REASON_LABEL, STATUS } from './format';
import { ChevronRightIcon } from '../../icons';

const rowStyles = xcss({
  display: 'block',
  width: '100%',
  paddingBlock: 'space.200',
  paddingInline: 'space.200',
  backgroundColor: 'elevation.surface',
  borderRadius: 'radius.large',
  textAlign: 'start',
  color: 'color.text',
  ':hover': { backgroundColor: 'elevation.surface.hovered' },
});

export function HandoffList({ open, startNew, openSetup }: { open: (id: string) => void; startNew: () => void; openSetup: () => void }) {
  const [list, setList] = useState<HandoffView[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    invoke('listHandoffs').then(
      (r) => ('error' in r ? setError(r.error) : setList(r.handoffs)),
      (e: unknown) => setError(errorText(e)),
    );
  }, []);
  useEffect(load, [load]);

  if (list && list.length === 0) {
    return (
      <Box paddingBlock="space.400">
        <EmptyState
          headingLevel={2}
          header="Plan your first handoff"
          description="When someone goes on leave, changes teams or leaves, Baton gathers their open work, code, pages and commitments, suggests who should take over each one, and flags what could slip. Nothing changes until you approve it."
          primaryAction={
            <Button appearance="primary" onClick={startNew}>
              Plan a handoff
            </Button>
          }
          secondaryAction={<Button onClick={openSetup}>Create demo data first</Button>}
        />
        <Box style={{ textAlign: 'center' }}>
          <Text size="small" color="color.text.subtle">
            New or empty site? Setup creates a sample project and space to try Baton on.
          </Text>
        </Box>
      </Box>
    );
  }

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center" space="space.200">
        <Stack space="space.050">
          <Heading size="medium" as="h2">
            Your handoffs
          </Heading>
          <Text color="color.text.subtle">Only you can see the handoffs you start.</Text>
        </Stack>
        <Button appearance="primary" onClick={startNew}>
          New handoff
        </Button>
      </Inline>

      {error && (
        <SectionMessage appearance="error" title="Couldn’t load your handoffs" actions={<SectionMessageAction onClick={load}>Try again</SectionMessageAction>}>
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {!list && !error && (
        <Stack space="space.200" testId="handoffs-loading">
          <Text color="color.text.subtle">Loading your handoffs…</Text>
          {[0, 1, 2].map((n) => (
            <Inline key={n} space="space.200" alignBlock="center">
              <Skeleton width="32px" />
              <Stack space="space.100" grow="fill">
                <Skeleton width="30%" />
                <Skeleton width="55%" />
              </Stack>
            </Inline>
          ))}
        </Stack>
      )}

      {list && list.length > 0 && (
        <Box as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {list.map((h, n) => (
            <Box as="li" key={h.id} style={n ? { borderTop: `${token('border.width')} solid ${token('color.border')}` } : undefined}>
              <HandoffRow h={h} onOpen={() => open(h.id)} />
            </Box>
          ))}
        </Box>
      )}
    </Stack>
  );
}

function runLine(e: NonNullable<HandoffView['summary']>['execution'] & object): string {
  if (e.state === 'running') return 'handing over now';
  const done = `${plural(e.reassigned, 'item')} reassigned${e.trackerKey ? ` (${e.trackerKey})` : ''}`;
  return e.failed ? `${done}, ${plural(e.failed, 'step')} not done` : `${done}${e.finishedAt ? ` ${formatWhen(e.finishedAt)}` : ''}`;
}

function HandoffRow({ h, onOpen }: { h: HandoffView; onOpen: () => void }) {
  const s = h.summary;
  const items = s ? s.openWork + s.inFlightCode + s.knowledge + s.commitments : 0;
  return (
    <Pressable xcss={rowStyles} onClick={onOpen} aria-label={`Open ${h.subject.name}’s handoff`}>
      <Inline space="space.200" alignBlock="center">
        <Initials name={h.subject.name} />
        <Stack space="space.050" grow="fill">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text weight="semibold">{h.subject.name}</Text>
            <Lozenge appearance={STATUS[h.status].appearance}>{STATUS[h.status].text}</Lozenge>
          </Inline>
          <Text size="small" color="color.text.subtle">
            {[REASON_LABEL[h.reason], h.lastDay && `last day ${formatDay(h.lastDay)}`, s?.execution ? runLine(s.execution) : `started ${formatWhen(h.createdAt)}`].filter(Boolean).join(' · ')}
          </Text>
        </Stack>
        {s && (
          <Box style={{ whiteSpace: 'nowrap', textAlign: 'end' }}>
            <Stack space="space.050" alignInline="end">
            <Text size="small">{plural(items, 'item')}</Text>
            <Text size="small" color={s.highRisks ? 'color.text.danger' : 'color.text.subtle'}>
              {s.highRisks ? plural(s.highRisks, 'high risk') : plural(s.risks, 'risk')}
            </Text>
            </Stack>
          </Box>
        )}
        <ChevronRightIcon label="" color={token('color.icon.subtle')} />
      </Inline>
    </Pressable>
  );
}
