// Bus-factor radar (Phase 7): pick a Jira project and a Confluence space, scan as the signed-in user,
// and see what only one person holds, ranked, with who holds the most. "Plan a shadow" opens a dialog
// that creates one task after the user confirms.

import Button from '@atlaskit/button/new';
import { Label } from '@atlaskit/form';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Select from '@atlaskit/select';
import Spinner from '@atlaskit/spinner';
import { token } from '@atlaskit/tokens';
import { useEffect, useMemo, useState } from 'react';
import type { Place, Radar, RadarFlag, RadarPersonRow, RadarScanView } from '../../../../../src/shared/defs';
import { firstName } from '../../core';
import { CheckCircleIcon, ErrorIcon } from '../../icons';
import { Card, Chip, Initials, openInProduct, ProductLink, Skeleton } from '../handoffs/bits';
import { errorText, formatWhen, plural } from '../handoffs/format';
import { exposureText } from './format';
import { openPlanShadow, useRadar, type ShadowCreated } from './hooks';

type Option = { label: string; value: string | null };
const NO_SPACE: Option = {
  label: 'No Confluence space (Jira only)',
  value: null,
};
const placeOption = (p: Place): Option => ({
  label: `${p.name} (${p.key})`,
  value: p.id,
});

const LEVEL: Record<RadarFlag['level'], { text: string; appearance: 'removed' | 'moved' | 'default' }> = {
  high: { text: 'High impact', appearance: 'removed' },
  medium: { text: 'Medium impact', appearance: 'moved' },
  low: { text: 'Low impact', appearance: 'default' },
};
const ONLY = token('color.chart.danger.bold');
const MOSTLY = token('color.chart.warning.bold');

export function RadarView({ openSetup }: { openSetup: () => void }) {
  const { home, loadError, radar, scan, scanning, scanError, load, start } = useRadar();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const [created, setCreated] = useState<ShadowCreated | null>(null);
  const [shadowError, setShadowError] = useState<string | null>(null);

  useEffect(() => {
    if (!home) return;
    setProjectId((p) => p ?? home.places.defaultProjectId ?? null);
    setSpaceId((s) => s ?? home.places.defaultSpaceId);
  }, [home]);

  function chooseProject(id: string | null) {
    setProjectId(id);
    setCreated(null);
    if (id) void load(id);
  }

  async function planShadow(f: RadarFlag) {
    if (!radar) return;
    setShadowError(null);
    try {
      await openPlanShadow(radar.project.id, f.id, (c) => {
        setCreated(c);
        void load(radar.project.id);
      });
    } catch (e) {
      setShadowError(errorText(e));
    }
  }

  if (loadError) {
    return (
      <SectionMessage appearance="error" title="Baton couldn’t open the radar" actions={<SectionMessageAction onClick={() => void load(projectId ?? undefined)}>Try again</SectionMessageAction>}>
        <Text>{loadError}</Text>
      </SectionMessage>
    );
  }
  if (!home) {
    return (
      <Stack space="space.150">
        <Skeleton width="40%" />
        <Skeleton width="65%" />
      </Stack>
    );
  }

  const shown = radar && radar.project.id === projectId ? radar : null;
  return (
    <Box style={{ maxWidth: 1040 }}>
      <Stack space="space.300">
        <Stack space="space.100">
          <Heading size="medium" as="h2">
            Who would we miss?
          </Heading>
          <Text color="color.text.subtle">Find the epics and pages only one person knows, before anyone leaves, and plan a shadow so a second person learns them.</Text>
        </Stack>
        <Controls
          home={home}
          projectId={projectId}
          spaceId={spaceId}
          setProjectId={chooseProject}
          setSpaceId={setSpaceId}
          scanning={scanning}
          hasResult={Boolean(shown)}
          onScan={() => projectId && void start(projectId, spaceId)}
        />
        {scanError && (
          <SectionMessage appearance="error" title="The scan stopped">
            <Text>{scanError}</Text>
          </SectionMessage>
        )}
        {scan && (scanning || !scan.done) && <ScanProgress scan={scan} scanning={scanning} />}
        {created && (
          <SectionMessage
            appearance={created.existing ? 'information' : 'success'}
            title={created.existing ? `A shadow was already planned: ${created.key}` : `Shadow planned: ${created.key}${created.assignee ? `, assigned to ${created.assignee}` : ''}`}
            actions={
              created.url
                ? [
                    <SectionMessageAction key="open" onClick={() => openInProduct({ url: created.url, key: created.key })}>
                      Open {created.key}
                    </SectionMessageAction>,
                  ]
                : []
            }
          >
            {created.notes.length > 0 ? (
              <Stack space="space.050">
                {created.notes.map((n) => (
                  <Text key={n}>{n}</Text>
                ))}
              </Stack>
            ) : (
              <Text>It stays on the radar until the task is done; then they count as knowing it.</Text>
            )}
          </SectionMessage>
        )}
        {shadowError && (
          <SectionMessage appearance="error" title="The shadow dialog didn’t open">
            <Text>{shadowError}</Text>
          </SectionMessage>
        )}
        {shown ? <Results radar={shown} onPlan={planShadow} /> : !home.places.projects.length ? <NoProjects openSetup={openSetup} /> : !scanning && !scan?.done && <NotScanned />}
      </Stack>
    </Box>
  );
}

function Controls(props: {
  home: NonNullable<ReturnType<typeof useRadar>['home']>;
  projectId: string | null;
  spaceId: string | null;
  setProjectId: (id: string | null) => void;
  setSpaceId: (id: string | null) => void;
  scanning: boolean;
  hasResult: boolean;
  onScan: () => void;
}) {
  const { home, projectId, spaceId, scanning, hasResult } = props;
  const projects = home.places.projects.map(placeOption);
  const confluence = home.places.confluence;
  const spaces = [...confluence.spaces.map(placeOption), NO_SPACE];
  return (
    <Card padding="space.200">
      <Stack space="space.150">
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: token('space.200'),
            alignItems: 'flex-end',
          }}
        >
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <Stack space="space.050">
              <Label htmlFor="radar-project">Jira project</Label>
              <Select<Option, false>
                inputId="radar-project"
                options={projects}
                value={projects.find((o) => o.value === projectId) ?? null}
                onChange={(o) => props.setProjectId(o?.value ?? null)}
                placeholder={projects.length ? 'Choose a project' : 'No projects you can see'}
                isDisabled={scanning}
              />
            </Stack>
          </div>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <Stack space="space.050">
              <Label htmlFor="radar-space">Confluence space</Label>
              {confluence.access === 'ok' ? (
                <Select<Option, false>
                  inputId="radar-space"
                  options={spaces}
                  value={spaces.find((o) => o.value === spaceId) ?? NO_SPACE}
                  onChange={(o) => props.setSpaceId(o?.value ?? null)}
                  isDisabled={scanning}
                />
              ) : (
                <Box paddingBlock="space.075">
                  <Text color="color.text.subtle">
                    {confluence.access === 'not-connected' ? 'Baton isn’t connected to Confluence on this site: Jira only.' : 'Confluence isn’t available: Jira only.'}
                  </Text>
                </Box>
              )}
            </Stack>
          </div>
          <Button appearance={hasResult ? 'default' : 'primary'} onClick={props.onScan} isDisabled={!projectId || scanning} isLoading={scanning}>
            {hasResult ? 'Scan again' : 'Scan'}
          </Button>
        </div>
        <Text size="small" color="color.text.subtle">
          Baton reads only what you can see, as you. Scanning changes nothing.
        </Text>
      </Stack>
    </Card>
  );
}

function ScanProgress({ scan, scanning }: { scan: RadarScanView; scanning: boolean }) {
  const running = scanning ? scan.steps.find((s) => s.status === 'pending')?.id : undefined;
  return (
    <Card>
      <Stack space="space.200">
        <Heading size="small" as="h3">
          {!scan.space
            ? `Scanning ${scan.project.name}`
            : scan.space.name === scan.project.name
              ? `Scanning ${scan.project.name} in Jira and Confluence`
              : `Scanning ${scan.project.name} and the ${scan.space.name} space`}
        </Heading>
        <List as="ol" gap="space.150">
          {scan.steps.map((s) => (
            <li
              key={s.id}
              style={{
                display: 'flex',
                gap: token('space.100'),
                alignItems: 'flex-start',
              }}
            >
              <Box
                style={{
                  width: 20,
                  display: 'flex',
                  justifyContent: 'center',
                  paddingTop: 2,
                }}
              >
                {s.status === 'done' ? (
                  <CheckCircleIcon label="Done" color={token('color.icon.success')} />
                ) : s.status === 'failed' ? (
                  <ErrorIcon label="Failed" color={token('color.icon.danger')} />
                ) : s.id === running ? (
                  <Spinner size="small" label="Running" />
                ) : (
                  <span
                    aria-hidden
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: token('color.border'),
                      marginTop: 6,
                    }}
                  />
                )}
              </Box>
              <Stack space="space.025">
                <Text weight={s.id === running ? 'semibold' : 'regular'} color={s.status === 'skipped' ? 'color.text.subtlest' : 'color.text'}>
                  {s.label}
                </Text>
                {(s.summary || s.error) && (
                  <Text size="small" color={s.status === 'failed' ? 'color.text.danger' : 'color.text.subtle'}>
                    {s.error ?? s.summary}
                  </Text>
                )}
              </Stack>
            </li>
          ))}
        </List>
      </Stack>
    </Card>
  );
}

/** A list without the browser's bullets and indent. */
function List({ as = 'ul', gap, children }: { as?: 'ul' | 'ol'; gap: Parameters<typeof token>[0]; children: React.ReactNode }) {
  const Tag = as;
  return (
    <Tag
      style={{
        listStyle: 'none',
        margin: 0,
        padding: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: token(gap),
      }}
    >
      {children}
    </Tag>
  );
}

function NoProjects({ openSetup }: { openSetup: () => void }) {
  return (
    <SectionMessage appearance="information" title="No Jira projects to scan" actions={<SectionMessageAction onClick={openSetup}>Open Setup</SectionMessageAction>}>
      <Text>You can’t see any Jira projects on this site. Ask a Jira admin for access, or create the demo workspace in Setup and scan that.</Text>
    </SectionMessage>
  );
}

function NotScanned() {
  return (
    <Card>
      <Stack space="space.100">
        <Heading size="small" as="h3">
          Not scanned yet
        </Heading>
        <Text color="color.text.subtle">
          Choose a project and press Scan. Baton checks who has worked on each open epic and who has edited each page, then ranks what only one person holds by how much it would hurt if they were
          away.
        </Text>
      </Stack>
    </Card>
  );
}

type KindFilter = 'all' | 'epic' | 'page';

function Results({ radar, onPlan }: { radar: Radar; onPlan: (f: RadarFlag) => void }) {
  const [kind, setKind] = useState<KindFilter>('all');
  const [person, setPerson] = useState<string | null>(null);
  const flags = useMemo(() => radar.flags.filter((f) => (kind === 'all' || f.kind === kind) && (!person || f.holder.accountId === person)), [radar.flags, kind, person]);
  const single = radar.flags.filter((f) => f.exposure === 'single').length;
  const mostly = radar.flags.length - single;
  const epics = radar.flags.filter((f) => f.kind === 'epic').length;
  const who = radar.people.find((p) => p.person.accountId === person);
  const checked = `Checked ${plural(radar.checked.epics, 'open epic')} (${plural(radar.checked.items, 'work item')}) in ${radar.project.key}${radar.space ? ` and ${plural(radar.checked.pages, 'page')} in ${radar.space.name}` : ''} ${formatWhen(radar.scannedAt)}.`;

  if (!radar.flags.length) {
    return (
      <Stack space="space.200">
        <SectionMessage appearance="success" title={`Nothing in ${radar.project.name} depends on one person`}>
          <Text>{checked}</Text>
        </SectionMessage>
        <Gaps radar={radar} />
        <HowItWorks />
      </Stack>
    );
  }

  return (
    <Stack space="space.300">
      <Stack space="space.050">
        <Heading size="small" as="h3">
          {plural(radar.flags.length, 'single point of failure', 'single points of failure')} in {radar.project.name}
        </Heading>
        <Text color="color.text.subtle">
          {single ? `${single} held by one person alone` : ''}
          {single && mostly ? ', ' : ''}
          {mostly ? `${mostly} mostly by one person` : ''}. {checked}
        </Text>
      </Stack>

      <PeopleBars rows={radar.people} selected={person} onSelect={(id) => setPerson((p) => (p === id ? null : id))} />

      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Inline space="space.050" role="group" aria-label="Show">
            {(
              [
                ['all', `All ${radar.flags.length}`],
                ['epic', `Epics ${epics}`],
                ['page', `Pages ${radar.flags.length - epics}`],
              ] as Array<[KindFilter, string]>
            ).map(([k, label]) => (
              <Button key={k} spacing="compact" isSelected={kind === k} onClick={() => setKind(k)} aria-pressed={kind === k}>
                {label}
              </Button>
            ))}
          </Inline>
          {who && (
            <Inline space="space.050" alignBlock="center">
              <Text size="small" color="color.text.subtle">
                Held by {who.person.name}
              </Text>
              <Button spacing="compact" appearance="subtle" onClick={() => setPerson(null)}>
                Show everyone
              </Button>
            </Inline>
          )}
        </Inline>
        <List gap="space.100">
          {flags.map((f) => (
            <FlagRow key={f.id} flag={f} onPlan={() => onPlan(f)} />
          ))}
        </List>
        {!flags.length && <Text color="color.text.subtle">Nothing matches this filter.</Text>}
      </Stack>
      <Gaps radar={radar} />
      <HowItWorks />
    </Stack>
  );
}

function PeopleBars({ rows, selected, onSelect }: { rows: RadarPersonRow[]; selected: string | null; onSelect: (id: string) => void }) {
  const top = rows.slice(0, 8);
  const max = Math.max(1, ...top.map((r) => r.single + r.mostly));
  return (
    <Card padding="space.200">
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
          <Heading size="xsmall" as="h4">
            Who holds the most alone
          </Heading>
          <Inline space="space.150" alignBlock="center" aria-hidden>
            <Legend color={ONLY} label="Only them" />
            <Legend color={MOSTLY} label="Mostly them" />
          </Inline>
        </Inline>
        <List gap="space.075">
          {top.map((r) => {
            const on = selected === r.person.accountId;
            return (
              <li key={r.person.accountId} style={{ listStyle: 'none' }}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={`${r.person.name}: ${r.single} only them, ${r.mostly} mostly them. ${on ? 'Showing only theirs.' : 'Show only theirs.'}`}
                  onClick={() => onSelect(r.person.accountId)}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(140px, 200px) 1fr auto',
                    alignItems: 'center',
                    gap: token('space.150'),
                    width: '100%',
                    padding: `${token('space.050')} ${token('space.100')}`,
                    border: 'none',
                    borderRadius: token('radius.small'),
                    background: on ? token('color.background.selected') : 'transparent',
                    cursor: 'pointer',
                    textAlign: 'left',
                    font: 'inherit',
                    color: token('color.text'),
                  }}
                >
                  <Inline space="space.100" alignBlock="center">
                    <Initials name={r.person.name} size="small" />
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {r.person.name}
                    </span>
                    {!r.active && <Lozenge>Inactive</Lozenge>}
                  </Inline>
                  <span style={{ display: 'flex', gap: 2, height: 12 }}>
                    {r.single > 0 && (
                      <span
                        style={{
                          width: `${(r.single / max) * 100}%`,
                          background: ONLY,
                          borderRadius: token('radius.xsmall'),
                        }}
                      />
                    )}
                    {r.mostly > 0 && (
                      <span
                        style={{
                          width: `${(r.mostly / max) * 100}%`,
                          background: MOSTLY,
                          borderRadius: token('radius.xsmall'),
                        }}
                      />
                    )}
                  </span>
                  <span
                    style={{
                      font: token('font.body.small'),
                      color: token('color.text.subtle'),
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {r.single} only{r.mostly ? ` · ${r.mostly} mostly` : ''}
                  </span>
                </button>
              </li>
            );
          })}
        </List>
        {rows.length > top.length && (
          <Text size="small" color="color.text.subtle">
            And {plural(rows.length - top.length, 'other person', 'other people')}.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <Inline space="space.050" alignBlock="center">
      <span
        style={{
          width: 10,
          height: 10,
          borderRadius: token('radius.xsmall'),
          background: color,
        }}
      />
      <Text size="small" color="color.text.subtle">
        {label}
      </Text>
    </Inline>
  );
}

function FlagRow({ flag: f, onPlan }: { flag: RadarFlag; onPlan: () => void }) {
  const level = LEVEL[f.level];
  return (
    <li style={{ listStyle: 'none' }}>
      <Card padding="space.200">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr auto',
            gap: token('space.200'),
            alignItems: 'start',
          }}
        >
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={level.appearance}>{level.text}</Lozenge>
              <Text size="small" color="color.text.subtle">
                {f.kind === 'epic' ? 'Epic' : 'Page'}
                {f.key ? ` ${f.key}` : ''}
              </Text>
            </Inline>
            <Text weight="semibold">
              <ProductLink target={{ url: f.url, key: f.key }}>{f.title}</ProductLink>
            </Text>
            <Inline space="space.075" alignBlock="center">
              <Initials name={f.holder.name} size="small" />
              <Text color={f.exposure === 'single' ? 'color.text' : 'color.text.subtle'}>{exposureText(f)}</Text>
            </Inline>
            {f.reasons.length > 0 && (
              <Inline space="space.050" shouldWrap>
                {f.reasons.map((r) => (
                  <Chip key={r}>{r}</Chip>
                ))}
              </Inline>
            )}
          </Stack>
          <Box style={{ minWidth: 180, textAlign: 'right' }}>
            <ShadowCell flag={f} onPlan={onPlan} />
          </Box>
        </div>
      </Card>
    </li>
  );
}

function ShadowCell({ flag: f, onPlan }: { flag: RadarFlag; onPlan: () => void }) {
  if (f.shadow && !f.shadow.done) {
    return (
      <Stack space="space.050">
        <Inline space="space.050" alignBlock="center" alignInline="end">
          <Lozenge appearance="inprogress">Shadow planned</Lozenge>
        </Inline>
        <Text size="small" color="color.text.subtle">
          <ProductLink target={{ url: f.shadow.url, key: f.shadow.key }}>{f.shadow.key}</ProductLink>
          {f.shadow.assignee ? ` · ${firstName(f.shadow.assignee.name)}` : ' · not assigned'} · {f.shadow.status}
        </Text>
      </Stack>
    );
  }
  return (
    <Stack space="space.050">
      <Inline alignInline="end">
        <Button onClick={onPlan} aria-label={`Plan a shadow for ${f.title}`}>
          Plan a shadow
        </Button>
      </Inline>
      {f.shadow?.done ? (
        <Text size="small" color="color.text.subtle">
          Earlier shadow: {f.shadow.key} (done)
        </Text>
      ) : f.candidates[0] ? (
        <Text size="small" color="color.text.subtle">
          Suggested: {f.candidates[0].person.name}
        </Text>
      ) : null}
    </Stack>
  );
}

function Gaps({ radar }: { radar: Radar }) {
  if (!radar.gaps.length) return null;
  return (
    <SectionMessage appearance="warning" title="This scan may be incomplete">
      <Stack space="space.050">
        {radar.gaps.map((g) => (
          <Text key={g}>{g}</Text>
        ))}
      </Stack>
    </SectionMessage>
  );
}

function HowItWorks() {
  return (
    <Stack space="space.050">
      <Heading size="xxsmall" as="h4">
        How Baton decides
      </Heading>
      <Text size="small" color="color.text.subtle">
        An open epic is held by everyone assigned to its work items. “Only” means that is one person; “mostly” means one person has at least 3 in 4 of them. A page is held by everyone who edited it,
        from Teamwork Graph or the page’s history, and its owner; the space’s home page isn’t checked. Impact goes up with open, in-progress, urgent and blocking work, and for runbooks, on-call guides and decision records. An open shadow
        task doesn’t count yet; once it’s done, its assignee counts as a second holder.
      </Text>
    </Stack>
  );
}
