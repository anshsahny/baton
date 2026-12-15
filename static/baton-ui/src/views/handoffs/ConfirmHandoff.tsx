// The confirmation dialog (a Forge modal showing this app with `extension.modal`): every change the
// handoff will make, read from Jira as it is now, and where the handover will live. Nothing is written
// until "Hand over" is pressed; then the page that opened it runs the handoff.

import Button from '@atlaskit/button/new';
import { HelperMessage, Label } from '@atlaskit/form';
import Heading from '@atlaskit/heading';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import Select from '@atlaskit/select';
import { token } from '@atlaskit/tokens';
import { view } from '@forge/bridge';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { HandOverPreview, Place, PreviewItem } from '../../../../../src/shared/defs';
import { invoke } from '../../api';
import { firstName } from '../../core';
import { Skeleton } from './bits';
import { errorText, plural } from './format';

type Option = { label: string; value: string | null };
const NO_PAGE: Option = { label: 'No handover page', value: null };
const placeOption = (p: Place): Option => ({ label: `${p.name} (${p.key})`, value: p.id });

export function ConfirmHandoff({ id }: { id: string }) {
  const [preview, setPreview] = useState<HandOverPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    invoke('previewHandOver', { id }).then(
      (r) => {
        if ('error' in r) return setLoadError(r.error);
        setPreview(r);
        setProjectId(r.defaultProjectId ?? r.projects[0]?.id ?? null);
        setSpaceId(r.confluence.access === 'ok' ? (r.confluence.defaultSpaceId ?? null) : null);
      },
      (e: unknown) => setLoadError(errorText(e)),
    );
  }, [id]);

  const close = (started = false) => void view.close(started ? { started: true } : undefined);

  async function start() {
    if (!projectId) return;
    setStarting(true);
    setStartError(null);
    try {
      const r = await invoke('startHandOver', { id, projectId, spaceId });
      if ('error' in r) throw new Error(r.error);
      close(true);
    } catch (e) {
      setStartError(errorText(e));
      setStarting(false);
    }
  }

  const blocked = !preview || preview.blockers.length > 0 || !projectId;

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: token('elevation.surface.overlay') }}>
      <Box paddingInline="space.300" paddingBlockStart="space.300" paddingBlockEnd="space.200">
        <Heading size="medium" as="h1">
          {preview ? `Hand over ${preview.subject.name}’s work` : 'Hand over'}
        </Heading>
      </Box>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: `0 ${token('space.300')} ${token('space.200')}` }}>
        {loadError ? (
          <SectionMessage appearance="error" title="Baton couldn’t prepare the handoff">
            <Text>{loadError} Nothing was changed.</Text>
          </SectionMessage>
        ) : !preview ? (
          <Stack space="space.150">
            <Text color="color.text.subtle">Checking each work item in Jira…</Text>
            <Skeleton width="70%" />
            <Skeleton width="55%" />
            <Skeleton width="62%" />
          </Stack>
        ) : (
          <Body preview={preview} projectId={projectId} spaceId={spaceId} setProjectId={setProjectId} setSpaceId={setSpaceId} />
        )}
      </div>
      <Box paddingInline="space.300" paddingBlock="space.200" style={{ borderTop: `${token('border.width')} solid ${token('color.border')}` }}>
        <Stack space="space.150">
          {startError && (
            <SectionMessage appearance="error" title="The handoff didn’t start">
              <Text>{startError} Nothing was changed.</Text>
            </SectionMessage>
          )}
          <Inline space="space.100" alignBlock="center" spread="space-between">
            <Text size="small" color="color.text.subtle">
              {preview && !loadError ? `Changes are made as you, ${preview.by.name}, and recorded in the handoff’s activity log.` : ''}
            </Text>
            <Inline space="space.100">
              <Button appearance="subtle" onClick={() => close()} isDisabled={starting}>
                Cancel
              </Button>
              {!loadError && (
                <Button appearance="primary" onClick={start} isDisabled={blocked} isLoading={starting}>
                  Hand over
                </Button>
              )}
            </Inline>
          </Inline>
        </Stack>
      </Box>
    </div>
  );
}

interface BodyProps {
  preview: HandOverPreview;
  projectId: string | null;
  spaceId: string | null;
  setProjectId: (id: string | null) => void;
  setSpaceId: (id: string | null) => void;
}

function Body({ preview: p, projectId, spaceId, setProjectId, setSpaceId }: BodyProps) {
  const project = p.projects.find((x) => x.id === projectId);
  const space = p.confluence.spaces.find((x) => x.id === spaceId);
  const changes = useMemo(() => p.items.filter((i) => i.action === 'reassign' || i.action === 'already' || i.action === 'changed'), [p.items]);
  const listed = useMemo(() => p.items.filter((i) => i.action === 'list' || i.action === 'unowned'), [p.items]);
  const sample = p.comment ? p.items.find((i) => i.key === p.comment!.key) : undefined;
  const projectOptions = p.projects.map(placeOption);
  const spaceOptions = [...p.confluence.spaces.map(placeOption), NO_PAGE];

  const plan: ReactNode[] = [];
  if (p.counts.reassign) plan.push(<>Reassign {plural(p.counts.reassign, 'work item')} to {plural(p.counts.people, 'person', 'people')}, with a comment on each saying why them and what to know.</>);
  if (p.counts.already) plan.push(<>Comment on {plural(p.counts.already, 'work item')} already assigned to {p.counts.already === 1 ? 'its' : 'their'} new owner.</>);
  if (p.counts.changed) plan.push(<>Leave {plural(p.counts.changed, 'work item')} alone: {p.counts.changed === 1 ? 'it has' : 'they have'} changed hands since the pack was built.</>);
  plan.push(<>Create a Handoff work item{project ? ` in ${project.name}` : ''} that lists who takes over what{p.decisions ? `, ${plural(p.decisions, 'decision')}` : ''}{p.risks ? ` and ${plural(p.risks, 'risk')}` : ''}.</>);
  plan.push(space ? <>Create a handover page in {space.name} with everything they need to know, linked from the work item.</> : <>No handover page: the Handoff work item holds the whole handover.</>);
  if (p.counts.unowned) plan.push(<>List {plural(p.counts.unowned, 'item')} with no new owner as needing one. Nothing changes on {p.counts.unowned === 1 ? 'it' : 'them'}.</>);
  if (p.counts.list) plan.push(<>List {plural(p.counts.list, 'page, pull request and commitment', 'pages, pull requests and commitments')} with {p.counts.list === 1 ? 'its' : 'their'} new owners. Baton doesn’t change {p.counts.list === 1 ? 'it' : 'them'}.</>);

  return (
    <Stack space="space.300">
      {p.blockers.length > 0 && (
        <SectionMessage appearance="error" title="This handoff can’t run yet">
          <Stack space="space.050">
            {p.blockers.map((b) => (
              <Text key={b}>{b}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Text>Baton will:</Text>
        <Box as="ul" style={{ margin: 0, paddingInlineStart: token('space.300') }}>
          {plan.map((line, n) => (
            <li key={n} style={{ marginBlockEnd: token('space.050') }}>
              <Text>{line}</Text>
            </li>
          ))}
        </Box>
        <Text size="small" color="color.text.subtle">
          Jira tells each new owner as usual. Nobody else’s work changes, and the handoff can be run again safely if anything fails.
        </Text>
      </Stack>

      {p.notCovered && (
        <SectionMessage appearance="warning" title="Some open work isn’t included">
          <Text>{p.notCovered} The handover says so too.</Text>
        </SectionMessage>
      )}

      {changes.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall" as="h2">
            Work items
          </Heading>
          <ChangeTable items={changes} />
        </Stack>
      )}

      <Stack space="space.200">
        <Heading size="xsmall" as="h2">
          Where the handover goes
        </Heading>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: token('space.200') }}>
          <Stack space="space.050">
            <Label htmlFor="baton-project">Handoff work item</Label>
            <Select<Option, false>
              inputId="baton-project"
              options={projectOptions}
              value={projectOptions.find((o) => o.value === projectId) ?? null}
              onChange={(o) => setProjectId(o?.value ?? null)}
              placeholder="Choose a project"
              menuPlacement="auto"
              menuPosition="fixed"
              aria-describedby="baton-project-help"
            />
            <HelperMessage>
              <span id="baton-project-help">“{p.trackerSummary}”, in a project you can create work items in.</span>
            </HelperMessage>
          </Stack>
          <Stack space="space.050">
            {p.confluence.access === 'ok' ? (
              <>
                <Label htmlFor="baton-space">Handover page</Label>
                <Select<Option, false>
                  inputId="baton-space"
                  options={spaceOptions}
                  value={spaceOptions.find((o) => o.value === spaceId) ?? NO_PAGE}
                  onChange={(o) => setSpaceId(o?.value ?? null)}
                  menuPlacement="auto"
                  menuPosition="fixed"
                  aria-describedby="baton-space-help"
                />
                <HelperMessage>
                  <span id="baton-space-help">{spaceId ? `“${p.pageTitle}”, in a Confluence space you can see.` : 'The Handoff work item will hold the whole handover.'}</span>
                </HelperMessage>
              </>
            ) : (
              <SectionMessage appearance={p.confluence.access === 'not-connected' ? 'information' : 'warning'} title="No handover page">
                <Text>
                  {p.confluence.access === 'not-connected'
                    ? 'Baton isn’t connected to Confluence on this site, so the Handoff work item will hold the whole handover.'
                    : `Baton couldn’t reach Confluence (${p.confluence.message ?? p.confluence.access}), so the Handoff work item will hold the whole handover.`}
                </Text>
              </SectionMessage>
            )}
          </Stack>
        </div>
      </Stack>

      {p.comment && (
        <Stack space="space.100">
          <Heading size="xsmall" as="h2">
            The comment {sample?.successor ? firstName(sample.successor.name) : 'the new owner'} gets on {p.comment.key}
          </Heading>
          <Box
            padding="space.150"
            style={{ whiteSpace: 'pre-wrap', borderRadius: token('radius.medium'), border: `${token('border.width')} solid ${token('color.border')}`, background: token('color.background.neutral.subtle'), font: token('font.body.small'), maxHeight: 260, overflowY: 'auto' }}
          >
            {p.comment.text}
          </Box>
          <Text size="small" color="color.text.subtle">
            Each new owner gets one like it on each of their work items, mentioning them.
          </Text>
        </Stack>
      )}

      {listed.length > 0 && (
        <details>
          <summary style={{ cursor: 'pointer', font: token('font.body'), color: token('color.text') }}>
            Listed on the handover, not changed ({listed.length})
          </summary>
          <Box as="ul" style={{ margin: `${token('space.100')} 0 0`, paddingInlineStart: token('space.300') }}>
            {listed.map((i) => (
              <li key={i.itemId} style={{ marginBlockEnd: token('space.050') }}>
                <Text>
                  {i.typeLabel}: {i.key ? `${i.key} ` : ''}
                  {i.title}
                </Text>{' '}
                <Text size="small" color={i.successor ? 'color.text.subtle' : 'color.text.warning'}>
                  {i.successor ? `→ ${i.successor.name}` : 'needs an owner'}
                </Text>
              </li>
            ))}
          </Box>
        </details>
      )}
    </Stack>
  );
}

const cell = { padding: `${token('space.100')} ${token('space.100')}`, borderBottom: `${token('border.width')} solid ${token('color.border')}`, textAlign: 'start' as const, verticalAlign: 'top' as const };

function ChangeTable({ items }: { items: PreviewItem[] }) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', font: token('font.body') }}>
      <thead>
        <tr>
          {['Work item', 'Assigned now', 'After'].map((h) => (
            <th key={h} scope="col" style={{ ...cell, font: token('font.body.small'), fontWeight: token('font.weight.semibold'), color: token('color.text.subtle') }}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((i) => (
          <tr key={i.itemId}>
            <td style={{ ...cell, width: '50%' }}>
              <Text weight="semibold">{i.key}</Text> <Text>{i.title}</Text>
            </td>
            <td style={cell}>
              <Text>{i.current ? i.current.name : 'Unassigned'}</Text>
            </td>
            <td style={cell}>
              {i.action === 'reassign' && <Text weight="semibold">{i.successor?.name}</Text>}
              {i.action === 'already' && (
                <Stack space="space.025">
                  <Text>{i.successor?.name}</Text>
                  <Text size="small" color="color.text.subtle">
                    Comment only
                  </Text>
                </Stack>
              )}
              {i.action === 'changed' && (
                <Stack space="space.025">
                  <Text>No change</Text>
                  <Text size="small" color="color.text.warning">
                    {i.note}
                  </Text>
                </Stack>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
