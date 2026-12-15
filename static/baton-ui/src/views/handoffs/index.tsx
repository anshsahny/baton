// Handoffs: the list (/handoffs), the wizard (/handoffs/new) and one handoff (/handoffs/<id>):
// live progress while it gathers, then the pack review.

import Button from '@atlaskit/button/new';
import EmptyState from '@atlaskit/empty-state';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import { useState } from 'react';
import type { HandoffView } from '../../../../../src/shared/defs';
import type { Nav } from '../../App';
import { Initials, Skeleton } from './bits';
import { errorText, formatDay, formatWhen, fromToday, REASON_LABEL, STATUS } from './format';
import { HandoffList } from './HandoffList';
import { openConfirmHandoff, rebuild, retryHandOver, useHandoff, useReview } from './hooks';
import { NewHandoff } from './NewHandoff';
import { PackReview } from './PackReview';
import { GatherProgress } from './Progress';
import { RunView } from './Run';
import { ArrowLeftIcon } from '../../icons';

const ID = /^\/handoffs\/([0-9a-f-]{36})/;

export function HandoffsView({ nav }: { nav: Nav }) {
  const { pathname, push } = nav;
  const id = ID.exec(pathname)?.[1];
  const page = id ? (
    <HandoffDetail key={id} id={id} back={() => push('/handoffs')} open={(next) => push(`/handoffs/${next}`)} openSetup={() => push('/setup')} />
  ) : pathname.startsWith('/handoffs/new') ? (
    <Stack space="space.300">
      <BackLink onClick={() => push('/handoffs')} />
      <NewHandoff onStarted={(next) => push(`/handoffs/${next}`)} onCancel={() => push('/handoffs')} />
    </Stack>
  ) : (
    <HandoffList open={(h) => push(`/handoffs/${h}`)} startNew={() => push('/handoffs/new')} openSetup={() => push('/setup')} />
  );
  return <Box style={{ maxWidth: 1040 }}>{page}</Box>;
}

function BackLink({ onClick }: { onClick: () => void }) {
  return (
    <Box>
      <Button appearance="subtle" spacing="compact" iconBefore={ArrowLeftIcon} onClick={onClick}>
        All handoffs
      </Button>
    </Box>
  );
}

function HandoffDetail({ id, back, open, openSetup }: { id: string; back: () => void; open: (id: string) => void; openSetup: () => void }) {
  const { handoff: h, error, refused, reload } = useHandoff(id);
  const { review, change, save } = useReview(id, h?.pack, h?.review);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildError, setRebuildError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  function handOver() {
    setDialogError(null);
    openConfirmHandoff(id, () => reload()).catch((e: unknown) => setDialogError(errorText(e)));
  }

  async function startOver() {
    if (!h) return;
    setRebuilding(true);
    setRebuildError(null);
    try {
      open(await rebuild(h));
    } catch (e) {
      setRebuildError(errorText(e));
    } finally {
      setRebuilding(false);
    }
  }

  if (error && !h) {
    return (
      <Stack space="space.300">
        <BackLink onClick={back} />
        {refused ? (
          <EmptyState headingLevel={2} header="This handoff isn’t available" description={`${error} Handoffs are only visible to the person who started them.`} primaryAction={<Button onClick={back}>Back to your handoffs</Button>} />
        ) : (
          <SectionMessage appearance="error" title="Couldn’t load this handoff" actions={<SectionMessageAction onClick={() => reload()}>Try again</SectionMessageAction>}>
            <Text>{error}</Text>
          </SectionMessage>
        )}
      </Stack>
    );
  }

  return (
    <Stack space="space.400">
      <BackLink onClick={back} />
      {!h ? (
        <Stack space="space.200">
          <Text color="color.text.subtle">Loading the handoff…</Text>
          <Inline space="space.200" alignBlock="center">
            <Skeleton width="48px" />
            <Stack space="space.100" grow="fill">
              <Skeleton width="35%" />
              <Skeleton width="50%" />
            </Stack>
          </Inline>
        </Stack>
      ) : (
        <>
          <Header h={h} onRebuild={h.status === 'ready' ? startOver : undefined} rebuilding={rebuilding} />
          {rebuildError && (
            <SectionMessage appearance="error" title="Couldn’t start a new build">
              <Text>{rebuildError}</Text>
            </SectionMessage>
          )}
          {error && (
            <SectionMessage appearance="warning" title="Lost touch with Baton" actions={<SectionMessageAction onClick={() => reload()}>Try again</SectionMessageAction>}>
              <Text>{error} Nothing is lost: it picks up where it left off.</Text>
            </SectionMessage>
          )}
          {(h.status === 'gathering' || h.status === 'analysing') && <GatherProgress h={h} />}
          {h.status === 'failed' && (
            <SectionMessage appearance="error" title="Baton couldn’t build this pack" actions={<SectionMessageAction onClick={startOver}>{rebuilding ? 'Starting…' : 'Try again'}</SectionMessageAction>}>
              <Text>{h.failure ?? 'Something went wrong while analysing.'} Nothing was changed in Jira or Confluence.</Text>
            </SectionMessage>
          )}
          {dialogError && (
            <SectionMessage appearance="error" title="Couldn’t open the confirmation">
              <Text>{dialogError}</Text>
            </SectionMessage>
          )}
          {h.status === 'ready' && h.pack && <PackReview pack={h.pack} review={review} save={save} onChange={change} onHandOver={handOver} openSetup={openSetup} />}
          {(h.status === 'handing-over' || h.status === 'handed-over') &&
            (h.execution ? (
              <RunView exec={h.execution} onRetry={async () => reload(await retryHandOver(id))} />
            ) : (
              <SectionMessage appearance="warning" title="This handoff’s run data is missing">
                <Text>Baton can’t show what it changed. The Handoff work item and the comments in Jira still have the details.</Text>
              </SectionMessage>
            ))}
          {h.status === 'ready' && !h.pack && (
            <SectionMessage appearance="warning" title="This pack’s data is missing" actions={<SectionMessageAction onClick={startOver}>Rebuild</SectionMessageAction>}>
              <Text>Rebuild it to gather everything again.</Text>
            </SectionMessage>
          )}
        </>
      )}
    </Stack>
  );
}

function Header({ h, onRebuild, rebuilding }: { h: HandoffView; onRebuild?: () => void; rebuilding: boolean }) {
  const meta = [REASON_LABEL[h.reason], h.lastDay && `last day ${formatDay(h.lastDay)} (${fromToday(h.lastDay)})`, `started ${formatWhen(h.createdAt)}`].filter(Boolean).join(' · ');
  return (
    <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap>
      <Inline space="space.200" alignBlock="center">
        <Initials name={h.subject.name} size="large" />
        <Stack space="space.050">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Heading size="large" as="h2">
              {h.subject.name}’s handoff
            </Heading>
            <Lozenge appearance={STATUS[h.status].appearance}>{STATUS[h.status].text}</Lozenge>
          </Inline>
          <Text color="color.text.subtle">{meta}</Text>
        </Stack>
      </Inline>
      {onRebuild && (
        <Button onClick={onRebuild} isLoading={rebuilding}>
          Rebuild pack
        </Button>
      )}
    </Inline>
  );
}
