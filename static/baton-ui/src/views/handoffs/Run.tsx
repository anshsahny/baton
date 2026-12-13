// A confirmed handoff: live progress while it runs, then what changed on each item, links to the
// Handoff work item and the handover page, a retry for anything that failed, and the activity log.

import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { token } from '@atlaskit/tokens';
import { useState, type ReactNode } from 'react';
import type { AuditEntry, ExecutionView, ItemTask } from '../../../../../src/shared/defs';
import { Card, ProductLink } from './bits';
import { formatTime, plural } from './format';
import { CheckCircleIcon, ErrorIcon, InformationIcon, WarningIcon } from '../../icons';

interface Props {
  exec: ExecutionView;
  onRetry: () => Promise<void>;
  /** Development only: run every step again, to check a re-run is safe. */
  onReplay?: () => Promise<void>;
}

export function RunView({ exec, onRetry, onReplay }: Props) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);
  const c = exec.counts;
  const work = exec.items.filter((t) => t.action !== 'list' && t.action !== 'unowned');
  const listed = exec.items.filter((t) => t.action === 'list' || t.action === 'unowned');
  const steps = [exec.tracker, exec.page, exec.finish, ...work];
  const finished = steps.filter((s) => s.status !== 'pending').length;
  const order = { failed: 0, pending: 1, done: 2, skipped: 3 } as const;
  const rows = [...work].sort((a, b) => order[a.status] - order[b.status]);

  async function retry() {
    setRetrying(true);
    setRetryError(null);
    try {
      await onRetry();
    } catch (e) {
      setRetryError(e instanceof Error ? e.message : String(e));
    } finally {
      setRetrying(false);
    }
  }

  const headline = exec.state === 'running' ? 'Handing over…' : exec.state === 'done' ? 'Handed over' : `Handed over, with ${plural(c.failed, 'step')} not done`;
  const summary = [
    c.reassigned && `${plural(c.reassigned, 'work item')} reassigned`,
    c.commented && `${plural(c.commented, 'comment')} posted`,
    c.skipped && `${c.skipped} left alone`,
    c.unowned && `${c.unowned} need${c.unowned === 1 ? 's' : ''} an owner`,
  ].filter(Boolean);

  return (
    <Stack space="space.400">
      <Card tone="accent">
        <Stack space="space.200">
          <Inline space="space.150" alignBlock="center">
            {exec.state === 'running' ? <Spinner size="medium" label="Handing over" /> : exec.state === 'done' ? <CheckCircleIcon label="" color={token('color.icon.success')} /> : <WarningIcon label="" color={token('color.icon.warning')} />}
            <Heading size="medium" as="h3">
              {headline}
            </Heading>
          </Inline>
          {exec.state === 'running' ? (
            <Stack space="space.100">
              <ProgressBar value={steps.length ? finished / steps.length : 0} ariaLabel={`${finished} of ${steps.length} steps done`} />
              <Text color="color.text.subtle">
                {finished} of {steps.length} steps done. Keep this page open; if you leave, it carries on from here when you open this handoff again.
              </Text>
            </Stack>
          ) : (
            <Text color="color.text.subtle">
              {[exec.finishedAt && `Finished ${formatTime(exec.finishedAt)}`, ...summary].filter(Boolean).join(' · ')}
            </Text>
          )}
          <Inline space="space.300" shouldWrap>
            <Place label="Handoff work item" task={exec.tracker.status} link={exec.tracker.key ? <ProductLink target={{ url: exec.tracker.url, key: exec.tracker.key }}>{exec.tracker.key}</ProductLink> : undefined} />
            <Place
              label="Handover page"
              task={exec.page.status}
              link={exec.page.url ? <ProductLink target={{ url: exec.page.url }}>{exec.page.title}</ProductLink> : undefined}
              note={exec.page.status === 'skipped' ? exec.page.note : undefined}
            />
          </Inline>
        </Stack>
      </Card>

      {exec.state === 'partial' && (
        <SectionMessage
          appearance="warning"
          title={`${plural(c.failed, 'step')} didn’t finish`}
          actions={<SectionMessageAction onClick={retrying ? undefined : retry}>{retrying ? 'Retrying…' : `Retry failed (${c.failed})`}</SectionMessageAction>}
        >
          <Stack space="space.050">
            {[exec.tracker, exec.page, exec.finish].map((t, n) => t.status === 'failed' && <Text key={n}>{t.error}</Text>)}
            <Text>Retrying is safe: Baton checks each work item again and never comments twice.</Text>
            {retryError && <Text color="color.text.danger">Couldn’t retry: {retryError}</Text>}
          </Stack>
        </SectionMessage>
      )}

      {rows.length > 0 && (
        <Stack space="space.150">
          <Heading size="small" as="h3">
            Work items
          </Heading>
          <Box as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {rows.map((t, n) => (
              <Box as="li" key={t.itemId} style={{ padding: `${token('space.150')} 0`, borderTop: n ? `${token('border.width')} solid ${token('color.border')}` : undefined }}>
                <ItemResult task={t} />
              </Box>
            ))}
          </Box>
        </Stack>
      )}

      {listed.length > 0 && (
        <Details title={`Listed on the handover, not changed (${listed.length})`}>
          <Box as="ul" style={{ margin: 0, paddingInlineStart: token('space.300') }}>
            {listed.map((t) => (
              <li key={t.itemId} style={{ marginBlockEnd: token('space.075') }}>
                <Text>
                  {t.typeLabel}:{' '}
                  <ProductLink target={{ url: t.url, key: t.key }}>{t.key ? `${t.key} ${t.title}` : t.title}</ProductLink>
                </Text>{' '}
                <Text size="small" color={t.successor ? 'color.text.subtle' : 'color.text.warning'}>
                  {t.successor ? `→ ${t.successor.name}` : 'needs an owner'}
                </Text>
              </li>
            ))}
          </Box>
        </Details>
      )}

      <Details title={`Activity log (${exec.audit.length})`}>
        <AuditLog entries={exec.audit} />
      </Details>

      {onReplay && exec.state !== 'running' && (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Button appearance="subtle" spacing="compact" onClick={() => onReplay().catch((e: unknown) => setReplayError(e instanceof Error ? e.message : String(e)))}>
            Run every step again (development check)
          </Button>
          <Text size="small" color={replayError ? 'color.text.danger' : 'color.text.subtlest'}>
            {replayError ?? 'Checks that a re-run finds what it already made instead of making it twice.'}
          </Text>
        </Inline>
      )}
    </Stack>
  );
}

function Place({ label, task, link, note }: { label: string; task: 'pending' | 'done' | 'failed' | 'skipped'; link?: ReactNode; note?: string }) {
  return (
    <Stack space="space.025">
      <Text size="small" color="color.text.subtle">
        {label}
      </Text>
      {link ?? <Text color={task === 'failed' ? 'color.text.danger' : 'color.text.subtle'}>{task === 'pending' ? 'Not created yet' : task === 'failed' ? 'Not created' : note ?? 'None'}</Text>}
    </Stack>
  );
}

function ItemResult({ task: t }: { task: ItemTask }) {
  const { icon, text, tone } = describe(t);
  return (
    <Inline space="space.150" alignBlock="start">
      <span style={{ display: 'inline-flex', paddingTop: 2 }}>{icon}</span>
      <Stack space="space.050" grow="fill">
        <Text>
          <ProductLink target={{ url: t.url, key: t.key }}>
            <Text weight="semibold">{t.key}</Text>
          </ProductLink>{' '}
          {t.title}
        </Text>
        <Text size="small" color={tone}>
          {text}
        </Text>
      </Stack>
    </Inline>
  );
}

function describe(t: ItemTask): { icon: ReactNode; text: string; tone: 'color.text.subtle' | 'color.text.danger' | 'color.text.warning' } {
  const to = t.successor?.name ?? 'the new owner';
  if (t.status === 'pending') return { icon: <Spinner size="small" label="Waiting" />, text: t.attempts ? 'Trying again…' : `Waiting to hand over to ${to}`, tone: 'color.text.subtle' };
  if (t.status === 'failed') return { icon: <ErrorIcon label="Failed" color={token('color.icon.danger')} />, text: t.error ?? 'Failed', tone: 'color.text.danger' };
  if (t.status === 'skipped') return { icon: <InformationIcon label="Left alone" color={token('color.icon.subtle')} />, text: t.note ?? 'Left alone.', tone: 'color.text.warning' };
  const comment = t.commentKept ? 'kept the comment from an earlier try' : 'comment added';
  const moved = t.assignee && t.assignee.before?.accountId !== t.assignee.after?.accountId;
  return {
    icon: <CheckCircleIcon label="Done" color={token('color.icon.success')} />,
    text: moved ? `Reassigned from ${t.assignee!.before?.name ?? 'Unassigned'} to ${to}; ${comment}` : `Already ${to}’s; ${comment}`,
    tone: 'color.text.subtle',
  };
}

const ACTION: Record<AuditEntry['action'], [ok: string, failed: string]> = {
  'run.start': ['Started the handoff for', 'Couldn’t start the handoff for'],
  'run.retry': ['Retried', 'Couldn’t retry'],
  'tracker.create': ['Created the Handoff work item', 'Couldn’t create the Handoff work item in'],
  'tracker.update': ['Added the results to', 'Couldn’t update'],
  'page.create': ['Created the handover page', 'Couldn’t create the handover page'],
  'page.update': ['Updated the handover page', 'Couldn’t update the handover page'],
  'item.reassign': ['Reassigned', 'Couldn’t reassign'],
  'item.comment': ['Commented on', 'Couldn’t comment on'],
  'item.skip': ['Left alone', 'Couldn’t check'],
};

function AuditLog({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length) return <Text color="color.text.subtle">Nothing yet.</Text>;
  return (
    <Box as="ol" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {entries.map((e, n) => (
        <li key={n} style={{ display: 'grid', gridTemplateColumns: 'minmax(84px, auto) 1fr', gap: token('space.150'), padding: `${token('space.075')} 0` }}>
          <Text size="small" color="color.text.subtlest">
            {formatTime(e.at)}
          </Text>
          <Stack space="space.025">
            <Text size="small" color={e.ok ? 'color.text' : 'color.text.danger'}>
              {ACTION[e.action][e.ok ? 0 : 1]} {e.url ? <ProductLink target={{ url: e.url }}>{e.target}</ProductLink> : e.target}
              {e.before !== undefined && e.after !== undefined ? `: ${e.before} → ${e.after}` : ''}
            </Text>
            {e.detail && (
              <Text size="small" color={e.ok ? 'color.text.subtle' : 'color.text.danger'}>
                {e.detail}
              </Text>
            )}
          </Stack>
        </li>
      ))}
    </Box>
  );
}

function Details({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary style={{ cursor: 'pointer', font: token('font.heading.xsmall'), color: token('color.text'), paddingBlock: token('space.050') }}>{title}</summary>
      <Box paddingBlockStart="space.150">{children}</Box>
    </details>
  );
}
