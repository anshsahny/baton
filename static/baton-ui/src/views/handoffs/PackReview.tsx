// The pack review: what the reviewer will hand over, to whom, what could slip, and what was decided.
// Choices save as they go; nothing changes in Jira or Confluence here.

import Button from '@atlaskit/button/new';
import { Checkbox } from '@atlaskit/checkbox';
import Heading from '@atlaskit/heading';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import { token } from '@atlaskit/tokens';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Decision, DecisionChange, ItemChange, Pack, Review } from '../../../../../src/shared/defs';
import { effectiveReview, firstName, SECTIONS, type PackItem, type Risk, type SectionId } from '../../core';
import { Card, Chip, DisclosureHeading, ScreenReaderOnly } from './bits';
import { DecisionList } from './DecisionList';
import { plural } from './format';
import type { SaveState } from './hooks';
import { ItemRow, itemLabel } from './ItemRow';
import { SummaryCard, type RevealTarget } from './SummaryCard';
import { ErrorIcon, InformationIcon, WarningIcon } from '../../icons';

const EMPTY: Record<SectionId, string> = {
  openWork: 'No open work assigned to them.',
  inFlightCode: 'No open pull requests found.',
  knowledge: 'No pages, posts or videos they created or own.',
  commitments: 'No goals, projects or meetings found.',
};

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

type PanelId = SectionId | 'risks' | 'decisions' | 'sources';

interface Props {
  pack: Pack;
  review: Review;
  save: SaveState;
  onChange: (changes: { items?: ItemChange[]; decisions?: DecisionChange[] }) => void;
  /** Opens the confirmation dialog. */
  onHandOver: () => void;
  openSetup: () => void;
}

export function PackReview({ pack, review, save, onChange, onHandOver, openSetup }: Props) {
  const name = firstName(pack.subject.name);
  const state = useMemo(() => effectiveReview(pack, review), [pack, review]);
  const risks = useMemo(() => [...pack.risks].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]), [pack.risks]);
  const [open, setOpen] = useState<Record<PanelId, boolean>>({ risks: true, openWork: true, inFlightCode: true, knowledge: true, commitments: true, decisions: true, sources: false });
  const [highlighted, setHighlighted] = useState<string | undefined>();
  const [allRisks, setAllRisks] = useState(false);
  // Every high risk, then enough of the rest to give a sense of them; the others are one click away.
  const shownRisks = allRisks ? risks : risks.slice(0, Math.max(risks.filter((r) => r.severity === 'high').length, 3));
  const timer = useRef<number | undefined>(undefined);

  // Stable DOM ids for jump links (item ids are ARIs, not valid id characters).
  const ids = useMemo(() => {
    const m = new Map<string, { dom: string; panel: PanelId }>();
    SECTIONS.forEach((s) => pack.sections[s.id].forEach((i, n) => m.set(`item:${i.id}`, { dom: `baton-${s.id}-${n}`, panel: s.id })));
    risks.forEach((r, n) => m.set(`risk:${r.id}`, { dom: `baton-risk-${n}`, panel: 'risks' }));
    (pack.ai?.decisions ?? []).forEach((d, n) => m.set(`decision:${d.id}`, { dom: `baton-decision-${n}`, panel: 'decisions' }));
    return m;
  }, [pack, risks]);

  const risksByItem = useMemo(() => {
    const m = new Map<string, Risk[]>();
    for (const r of risks) for (const id of r.itemIds) m.set(id, [...(m.get(id) ?? []), r]);
    return m;
  }, [risks]);

  const reveal = useCallback(
    (t: RevealTarget) => {
      const hit = ids.get(`${t.kind}:${t.id}`);
      if (!hit) return;
      setOpen((o) => ({ ...o, [hit.panel]: true }));
      if (t.kind === 'risk') setAllRisks(true);
      setHighlighted(t.id);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setHighlighted(undefined), 2000);
      requestAnimationFrame(() => {
        const el = document.getElementById(hit.dom);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el?.focus({ preventScroll: true });
      });
    },
    [ids],
  );

  const toggle = (p: PanelId) => setOpen((o) => ({ ...o, [p]: !o[p] }));
  const nothing = SECTIONS.every((s) => pack.sections[s.id].every((i) => !i.needsSuccessor));
  const failed = Object.keys(pack.gaps ?? {}).length > 0;
  const jiraOnly = pack.sections.openWork.filter((i) => i.origin === 'jira').length;

  return (
    <Stack space="space.400">
      <ReviewBar totals={state.totals} save={save} hasAi={!!pack.ai && pack.ai.status !== 'pending'} aiPending={pack.ai?.status === 'pending'} onHandOver={onHandOver} />

      <SummaryCard ai={pack.ai} name={name} reveal={reveal} />

      {nothing && (
        <SectionMessage
          appearance={failed ? 'warning' : 'information'}
          title={failed ? `Baton couldn’t read ${name}’s work` : `Baton found nothing to hand over for ${name}`}
          actions={failed ? undefined : <SectionMessageAction onClick={openSetup}>Open Setup</SectionMessageAction>}
        >
          <Text>
            {failed
              ? `${pack.busy ? 'Atlassian is busy right now. Wait a minute, then rebuild the pack.' : 'Rebuild the pack to try again.'} If it keeps happening, the checks in Setup show which source isn’t answering.`
              : `It checked their open work, code, pages, goals and meetings, as far as you can see them. If this site is new or empty, Setup can create sample data to try Baton on.`}
          </Text>
        </SectionMessage>
      )}

      {pack.solo && !nothing && (
        <SectionMessage appearance="information" title="No teammates found to suggest">
          <Text>{pack.soloHint ?? 'Choose who takes over each item.'}</Text>
        </SectionMessage>
      )}

      <Panel id="risks" title="Risks" count={risks.length} open={open.risks} onToggle={() => toggle('risks')}>
        {risks.length === 0 ? (
          <Text color="color.text.subtle">Nothing looks likely to slip.</Text>
        ) : (
          <Box as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            <Stack space="space.100">
              {shownRisks.map((r) => (
                <RiskRow key={r.id} risk={r} domId={ids.get(`risk:${r.id}`)!.dom} highlighted={highlighted === r.id} items={r.itemIds.map((id) => findItem(pack, id)).filter((i): i is PackItem => !!i)} reveal={reveal} />
              ))}
            </Stack>
            {shownRisks.length < risks.length && (
              <Box paddingBlockStart="space.150">
                <Button appearance="subtle" spacing="compact" onClick={() => setAllRisks(true)}>
                  Show {plural(risks.length - shownRisks.length, 'more risk')}
                </Button>
              </Box>
            )}
          </Box>
        )}
      </Panel>

      {SECTIONS.map((s) => {
        const items = pack.sections[s.id];
        const reviewable = items.filter((i) => state.items[i.id]);
        const teams = items.filter((i) => !state.items[i.id]);
        const included = reviewable.filter((i) => state.items[i.id].include).length;
        const allOn = reviewable.length > 0 && included === reviewable.length;
        return (
          <Panel
            key={s.id}
            id={s.id}
            title={s.label}
            count={items.length}
            open={open[s.id]}
            onToggle={() => toggle(s.id)}
            after={
              reviewable.length > 0 && (
                <Inline space="space.100" alignBlock="center">
                  <Text size="small" color="color.text.subtle">
                    {included} of {reviewable.length} handed over
                  </Text>
                  <Checkbox
                    isChecked={allOn}
                    isIndeterminate={included > 0 && !allOn}
                    onChange={() => onChange({ items: reviewable.map((i) => ({ itemId: i.id, include: !allOn })) })}
                    label={<ScreenReaderOnly>Hand over all of {s.label.toLowerCase()}</ScreenReaderOnly>}
                  />
                </Inline>
              )
            }
          >
            <Stack space="space.150">
              {s.id === 'openWork' && jiraOnly > 0 && (
                <Text size="small" color="color.text.subtle">
                  {plural(jiraOnly, 'item comes', 'items come')} straight from Jira: Teamwork Graph is still indexing {jiraOnly === 1 ? 'it' : 'them'}.
                </Text>
              )}
              {pack.gaps?.[s.id] && (
                <SectionMessage appearance="warning" title="This section may be incomplete">
                  <Text>
                    Couldn’t load {pack.gaps[s.id]!.join(', ')}. {pack.busy ? 'Atlassian was busy: wait a minute, then rebuild the pack.' : 'Rebuild the pack to try again.'}
                  </Text>
                </SectionMessage>
              )}
              {pack.limits?.[s.id] && (
                <SectionMessage appearance="information" title="Not everything is here">
                  <Text>{pack.limits[s.id]}</Text>
                </SectionMessage>
              )}
              {items.length === 0 && !pack.gaps?.[s.id] && <Text color="color.text.subtle">{EMPTY[s.id]}</Text>}
              {reviewable.length > 0 && (
                <Box as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {reviewable.map((i) => (
                    <ItemRow
                      key={i.id}
                      item={i}
                      domId={ids.get(`item:${i.id}`)!.dom}
                      state={state.items[i.id]}
                      risks={risksByItem.get(i.id) ?? []}
                      subjectId={pack.subject.accountId}
                      highlighted={highlighted === i.id}
                      onInclude={(include) => onChange({ items: [{ itemId: i.id, include }] })}
                      onSuccessor={(successor) => onChange({ items: [{ itemId: i.id, successor }] })}
                    />
                  ))}
                </Box>
              )}
              {teams.length > 0 && (
                <Stack space="space.075">
                  <Text size="small" weight="medium" color="color.text.subtle">
                    {teams.length === 1 ? 'Team' : 'Teams'} (for context; teams don’t change hands)
                  </Text>
                  <Inline space="space.050" shouldWrap>
                    {teams.map((t) => (
                      <span key={t.id} id={ids.get(`item:${t.id}`)!.dom} tabIndex={-1} style={{ outline: 'none', borderRadius: token('radius.small'), background: highlighted === t.id ? token('color.background.selected') : undefined }}>
                        <Chip>{t.title}</Chip>
                      </span>
                    ))}
                  </Inline>
                </Stack>
              )}
            </Stack>
          </Panel>
        );
      })}

      <Panel
        id="decisions"
        title="Decisions"
        count={pack.ai?.decisions.length}
        open={open.decisions}
        onToggle={() => toggle('decisions')}
        after={
          state.totals.decisions > 0 && (
            <Text size="small" color="color.text.subtle">
              {state.totals.decisionsIncluded} of {state.totals.decisions} passed on
            </Text>
          )
        }
      >
        <DecisionList
          ai={pack.ai}
          name={name}
          include={state.decisions}
          domId={(d: Decision) => ids.get(`decision:${d.id}`)!.dom}
          highlighted={highlighted}
          onInclude={(decisionId, include) => onChange({ decisions: [{ decisionId, include }] })}
        />
      </Panel>

      <Panel id="sources" title="How this pack was built" open={open.sources} onToggle={() => toggle('sources')}>
        <Sources pack={pack} />
      </Panel>
    </Stack>
  );
}

function findItem(pack: Pack, id: string): PackItem | undefined {
  for (const s of SECTIONS) {
    const hit = pack.sections[s.id].find((i) => i.id === id);
    if (hit) return hit;
  }
  return undefined;
}

function Panel({ id, title, count, open, onToggle, after, children }: { id: string; title: string; count?: number; open: boolean; onToggle: () => void; after?: ReactNode; children: ReactNode }) {
  const body = `baton-panel-${id}`;
  return (
    <Box as="section" aria-labelledby={`${body}-title`}>
      <Stack space="space.150">
        <span id={`${body}-title`} style={{ display: 'contents' }}>
          <DisclosureHeading open={open} onToggle={onToggle} controls={body} title={title} count={count} after={after || undefined} />
        </span>
        <div id={body} hidden={!open}>
          {open && children}
        </div>
      </Stack>
    </Box>
  );
}

interface BarProps {
  totals: ReturnType<typeof effectiveReview>['totals'];
  save: SaveState;
  hasAi: boolean;
  aiPending: boolean;
  onHandOver: () => void;
}

function ReviewBar({ totals, save, hasAi, aiPending, onHandOver }: BarProps) {
  // Why "Hand over" can't be pressed yet, if it can't.
  const wait = aiPending ? 'Available once the summary and decisions are ready.' : save.status === 'saving' ? 'Saving your choices…' : totals.included === 0 ? 'Include at least one item to hand over.' : null;
  type Stat = { value: string; label: string; tone?: 'warning' | 'success' };
  const successors: Stat =
    totals.missingSuccessor > 0 ? { value: String(totals.missingSuccessor), label: totals.missingSuccessor === 1 ? 'item needs a successor' : 'items need a successor', tone: 'warning' } : { value: 'All set', label: 'every item has a successor', tone: 'success' };
  const stats: Stat[] = [
    { value: `${totals.included} of ${totals.items}`, label: 'items to hand over' },
    { value: String(totals.people), label: totals.people === 1 ? 'person taking over' : 'people taking over' },
    ...(totals.items > 0 ? [successors] : []),
    ...(hasAi ? [{ value: `${totals.decisionsIncluded} of ${totals.decisions}`, label: 'decisions to pass on' }] : []),
  ];
  return (
    <Card padding="space.200">
      <Stack space="space.200">
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(150px, 1fr))`, gap: token('space.200') }}>
          {stats.map((s) => (
            <Stack key={s.label} space="space.025">
              <span style={{ font: token('font.heading.medium'), color: s.tone === 'warning' ? token('color.text.warning') : s.tone === 'success' ? token('color.text.success') : token('color.text') }}>{s.value}</span>
              <Text size="small" color="color.text.subtle">
                {s.label}
              </Text>
            </Stack>
          ))}
        </div>
        <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap>
          <Stack space="space.025">
            <Text size="small" color="color.text.subtle">
              Your choices save as you go. Nothing changes in Jira or Confluence until you hand over and confirm.
            </Text>
            <div aria-live="polite">
              <Text size="small" color={save.status === 'error' ? 'color.text.danger' : 'color.text.subtlest'}>
                {save.status === 'saving' ? 'Saving…' : save.status === 'saved' ? 'All changes saved' : save.status === 'error' ? save.message : ''}
              </Text>
            </div>
          </Stack>
          <Inline space="space.150" alignBlock="center">
            {wait && (
              <Text size="small" color="color.text.subtle" id="baton-handover-wait">
                {wait}
              </Text>
            )}
            <Button appearance="primary" onClick={onHandOver} isDisabled={!!wait} aria-describedby={wait ? 'baton-handover-wait' : undefined}>
              Hand over…
            </Button>
          </Inline>
        </Inline>
      </Stack>
    </Card>
  );
}

function RiskRow({ risk, domId, highlighted, items, reveal }: { risk: Risk; domId: string; highlighted: boolean; items: PackItem[]; reveal: (t: RevealTarget) => void }) {
  const Icon = risk.severity === 'high' ? ErrorIcon : risk.severity === 'medium' ? WarningIcon : InformationIcon;
  const color = risk.severity === 'high' ? 'color.icon.danger' : risk.severity === 'medium' ? 'color.icon.warning' : 'color.icon.subtle';
  return (
    <Box
      as="li"
      id={domId}
      tabIndex={-1}
      style={{
        padding: token('space.150'),
        borderRadius: token('radius.large'),
        background: highlighted ? token('color.background.selected') : token('elevation.surface'),
        border: `${token('border.width')} solid ${token('color.border')}`,
        borderInlineStart: `${token('border.width.selected')} solid ${risk.severity === 'high' ? token('color.border.danger') : risk.severity === 'medium' ? token('color.border.warning') : token('color.border')}`,
        transition: 'background 300ms',
        outline: 'none',
      }}
    >
      <Inline space="space.150" alignBlock="start">
        <span style={{ display: 'inline-flex', paddingTop: 2 }}>
          <Icon label={`${risk.severity} risk`} color={token(color)} />
        </span>
        <Stack space="space.075" grow="fill">
          <Text weight="semibold">{risk.title}</Text>
          <Text size="small" color="color.text.subtle">
            {risk.detail}
          </Text>
          {items.length > 0 && (
            <Inline space="space.050" shouldWrap>
              {items.slice(0, 4).map((i) => (
                <Chip key={i.id} onClick={() => reveal({ kind: 'item', id: i.id })} label={`Go to ${itemLabel(i)}`}>
                  {itemLabel(i)}
                </Chip>
              ))}
              {items.length > 4 && <Chip>+{items.length - 4} more</Chip>}
            </Inline>
          )}
        </Stack>
      </Inline>
    </Box>
  );
}

function Sources({ pack }: { pack: Pack }) {
  const ai = pack.ai;
  return (
    <Stack space="space.150">
      <Box as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        <Stack space="space.075">
          {pack.sources.map((s) => (
            <Box as="li" key={s.id}>
              <Inline space="space.100" spread="space-between">
                <Text size="small">{s.label}</Text>
                <Text size="small" color={s.ok ? 'color.text.subtle' : 'color.text.danger'}>
                  {s.ok ? plural(s.count, 'result') : `failed: ${s.error ?? 'unknown error'}`}
                  {s.unavailable ? ` · ${s.unavailable} you can’t open` : ''}
                  {s.fallback ? ' · stood in for the graph' : ''}
                  {s.ms !== undefined ? ` · ${(s.ms / 1000).toFixed(1)} s` : ''}
                </Text>
              </Inline>
            </Box>
          ))}
        </Stack>
      </Box>
      {ai && ai.status !== 'pending' && (
        <Text size="small" color="color.text.subtle">
          AI: {plural(ai.calls.length, 'Forge LLM call')}, {(ai.inputTokens + ai.outputTokens).toLocaleString()} tokens
          {ai.usd !== undefined ? `, about $${ai.usd < 0.01 ? '0.01' : ai.usd.toFixed(2)}` : ''}. {plural(ai.documents, 'comment or page', 'comments and pages')} read for decisions.
        </Text>
      )}
      <Text size="small" color="color.text.subtlest">
        Built {new Date(pack.builtAt).toLocaleString()} from what you can see. Everything ran on Atlassian; nothing left your site.
      </Text>
    </Stack>
  );
}
