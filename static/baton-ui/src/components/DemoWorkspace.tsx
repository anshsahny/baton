// "Create demo workspace" / "Remove demo workspace". The backend does one step per call (resolvers
// have a 25 s limit), so this component drives the steps and shows progress.

import Button from '@atlaskit/button/new';
import { Checkbox } from '@atlaskit/checkbox';
import Heading from '@atlaskit/heading';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DemoView } from '../../../../src/shared/defs';
import { invoke } from '../api';
import { errorText } from '../views/handoffs/format';
import { StepLozenge } from './StatusLozenge';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function DemoWorkspace({ onChanged, planHandoff }: { onChanged: () => void; planHandoff: () => void }) {
  const [view, setView] = useState<DemoView | null>(null);
  const [running, setRunning] = useState<'create' | 'remove' | null>(null);
  const [currentStep, setCurrentStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removeResults, setRemoveResults] = useState<{ ok: boolean; results: string[] } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [includeTeammates, setIncludeTeammates] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef(0);

  const load = useCallback(() => {
    setError(null);
    return invoke('getDemoWorkspace').then(setView, (e: unknown) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (running !== 'create') return;
    const t = setInterval(() => setElapsed(Date.now() - startedAt.current), 250);
    return () => clearInterval(t);
  }, [running]);

  async function create() {
    setRunning('create');
    setError(null);
    setRemoveResults(null);
    startedAt.current = Date.now();
    setElapsed(0);
    try {
      let busyRetries = 0;
      for (let i = 0; i < 20; i++) {
        const next = view?.steps.find((s) => s.status === 'pending' || s.status === 'failed');
        setCurrentStep(next?.id ?? null);
        const res = await invoke('seedDemoStep', { includeTeammates });
        if ('error' in res) {
          setError(res.error);
          break;
        }
        setView(res.view);
        if (res.busy) {
          if (++busyRetries > 10) {
            setError('Another demo workspace action is still running. Try again in a minute.');
            break;
          }
          await sleep(3000);
          continue;
        }
        if (res.ran?.status === 'failed') {
          setError(res.ran.detail ?? `Step "${res.ran.step}" failed.`);
          break;
        }
        if (res.done) break;
        setCurrentStep(res.view.steps.find((s) => s.status === 'pending' || s.status === 'failed')?.id ?? null);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setElapsed(Date.now() - startedAt.current);
      setRunning(null);
      setCurrentStep(null);
      onChanged();
    }
  }

  async function remove() {
    setConfirmOpen(false);
    setRunning('remove');
    setError(null);
    let failure: string | null = null;
    try {
      const res = await invoke('removeDemoWorkspace');
      if ('error' in res) failure = res.error;
      else setRemoveResults(res);
    } catch (e) {
      failure = errorText(e);
    } finally {
      await load();
      if (failure) setError(failure);
      setRunning(null);
      onChanged();
    }
  }

  if (!view) {
    if (!error) return <Spinner label="Loading demo workspace" />;
    return (
      <SectionMessage appearance="error" title="Couldn’t load the demo workspace" actions={<SectionMessageAction onClick={() => void load()}>Try again</SectionMessageAction>}>
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  const finished = view.steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const total = view.steps.length;
  const p = view.progress;

  return (
    <Stack space="space.200">
      <Heading size="small">Demo workspace</Heading>
      <Text as="p">
        Creates a sample payments team in your name: a Jira project with epics, stories, bugs, blockers and comments (some with decisions), and a Confluence space with decision records, a runbook and onboarding pages. Baton then has realistic
        work to hand off.
      </Text>

      {view.status === 'none' && !running && (
        <Stack space="space.100">
          <Checkbox isChecked={includeTeammates} onChange={(e) => setIncludeTeammates(e.target.checked)} label="Assign some of the work to up to 3 other people on this site" />
          <Inline space="space.100">
            <Button appearance="primary" onClick={create}>
              Create demo workspace
            </Button>
          </Inline>
        </Stack>
      )}

      {(view.status !== 'none' || running) && (
        <Stack space="space.150">
          <ProgressBar ariaLabel="Demo workspace progress" value={total ? finished / total : 0} appearance={view.status === 'complete' ? 'success' : 'default'} />
          <Text as="p" color="color.text.subtle">
            {view.status === 'complete' ? 'Ready' : running === 'create' ? 'Creating' : 'Not finished'}
            {view.project ? ` · Jira project ${view.project.key}` : ''}
            {view.space ? ` · Confluence space ${view.space.key}` : ''} · {p.issues[0]}/{p.issues[1]} work items · {p.links[0]}/{p.links[1]} blockers · {p.comments[0]}/{p.comments[1]} comments · {p.pages[0]}/{p.pages[1]} pages
            {running === 'create' ? ` · ${seconds(elapsed)}` : view.activeMs ? ` · ${seconds(view.activeMs)} server time` : ''}
          </Text>
          {view.teammates.length > 0 && (
            <Text as="p" color="color.text.subtle">
              Some work is assigned to {view.teammates.join(', ')}.
            </Text>
          )}
          {view.status !== 'none' && view.teammates.length === 0 && (
            <Text as="p" color="color.text.subtle">
              Solo mode: all work is assigned to you.
            </Text>
          )}
          <Stack space="space.075">
            {view.steps.map((s) => (
              <Inline key={s.id} space="space.100" alignBlock="center">
                <Box style={{ width: 72 }}>
                  <StepLozenge status={running === 'create' && currentStep === s.id ? 'running' : s.status} />
                </Box>
                <Text weight="medium">{s.label}</Text>
                {s.detail && <Text color={s.status === 'failed' ? 'color.text.danger' : 'color.text.subtle'}>{s.detail}</Text>}
                {s.ms !== undefined && <Text color="color.text.subtlest">{seconds(s.ms)}</Text>}
              </Inline>
            ))}
          </Stack>
          <Inline space="space.100">
            {view.status === 'creating' && !running && !view.ownedByOther && (
              <Button appearance="primary" onClick={create}>
                Continue creating
              </Button>
            )}
            {view.status === 'complete' && !running && (
              <Button appearance="primary" onClick={planHandoff}>
                Plan a handoff
              </Button>
            )}
            {view.status === 'complete' && !running && !view.ownedByOther && <Button onClick={create}>Create demo workspace</Button>}
            {!running && !view.ownedByOther && (
              <Button appearance="danger" onClick={() => setConfirmOpen(true)}>
                Remove demo workspace
              </Button>
            )}
            {running === 'remove' && <Spinner size="small" label="Removing" />}
          </Inline>
          {view.ownedByOther && <SectionMessage appearance="information">Someone else created this demo workspace, so only they can continue or remove it.</SectionMessage>}
        </Stack>
      )}

      {error && (
        <SectionMessage appearance="error" title="Something went wrong">
          <Text as="p">{error}</Text>
        </SectionMessage>
      )}
      {removeResults && (
        <SectionMessage appearance={removeResults.ok ? 'success' : 'warning'} title={removeResults.ok ? 'Demo workspace removed' : 'Not everything was removed'}>
          <Stack space="space.050">
            {removeResults.results.map((r) => (
              <Text as="p" key={r}>
                {r}
              </Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      <ModalTransition>
        {confirmOpen && (
          <Modal onClose={() => setConfirmOpen(false)}>
            <ModalHeader>
              <ModalTitle appearance="danger">Remove the demo workspace?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                {view.project && (
                  <Text as="p">
                    Jira project <strong>{view.project.key}</strong> and its {p.issues[0]} work items move to the Jira recycle bin, where a Jira admin can restore them.
                  </Text>
                )}
                {view.space && (
                  <Text as="p">
                    Confluence space <strong>{view.space.key}</strong> is <strong>deleted permanently</strong>, but only if it holds nothing except the pages Baton created. Otherwise Baton leaves it alone and tells you.
                  </Text>
                )}
                <Text as="p">Nothing else is touched.</Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirmOpen(false)}>
                Cancel
              </Button>
              <Button appearance="danger" onClick={remove}>
                Remove
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
}
