// Handoffs: start a handoff, watch it gather, and review the pack. Phase 3 keeps this plain so the
// engine can be verified on the site; Phase 5 makes it the polished review screen.

import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import Textfield from '@atlaskit/textfield';
import { token } from '@atlaskit/tokens';
import { router } from '@forge/bridge';
import { useCallback, useEffect, useState } from 'react';
import type { Decision, HandoffReason, HandoffView, Pack, PackAi, Person, SummaryLine } from '../../../../src/shared/defs';
import { invoke } from '../api';
import { StepLozenge } from '../components/StatusLozenge';
import type { Nav } from '../App';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const REASONS: Array<{ id: HandoffReason; label: string }> = [
  { id: 'leave', label: 'Going on leave' },
  { id: 'team-change', label: 'Changing teams' },
  { id: 'departure', label: 'Leaving the company' },
  { id: 'other', label: 'Other' },
];

const STATUS: Record<HandoffView['status'], { appearance: 'success' | 'removed' | 'inprogress' | 'default'; text: string }> = {
  gathering: { appearance: 'inprogress', text: 'Gathering' },
  analysing: { appearance: 'inprogress', text: 'Analysing' },
  ready: { appearance: 'success', text: 'Ready' },
  failed: { appearance: 'removed', text: 'Failed' },
};

const SECTIONS: Array<{ id: keyof Pack['sections']; label: string; empty: string }> = [
  { id: 'openWork', label: 'Open work', empty: 'No open work items assigned.' },
  { id: 'inFlightCode', label: 'In-flight code', empty: 'No open pull requests found.' },
  { id: 'knowledge', label: 'Knowledge owned', empty: 'No pages, posts or videos they created or own.' },
  { id: 'commitments', label: 'Commitments', empty: 'No goals, projects, meetings or teams found.' },
];

export function HandoffsView({ nav }: { nav: Nav }) {
  const { pathname, push } = nav;
  const id = /^\/handoffs\/([0-9a-f-]{36})/.exec(pathname)?.[1];
  return id ? <HandoffDetail key={id} id={id} onBack={() => push('/handoffs')} onOpen={(next) => push(`/handoffs/${next}`)} /> : <HandoffHome open={(h) => push(`/handoffs/${h}`)} />;
}

function HandoffHome({ open }: { open: (id: string) => void }) {
  const [list, setList] = useState<HandoffView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    invoke('listHandoffs').then((r) => ('error' in r ? setError(r.error) : setList(r.handoffs)), (e: unknown) => setError(String(e)));
  }, []);

  return (
    <Stack space="space.400">
      <NewHandoff onStarted={open} />
      <Stack space="space.150">
        <Heading size="small">Your handoffs</Heading>
        {error && <Text color="color.text.danger">{error}</Text>}
        {!list && !error && <Spinner size="small" label="Loading handoffs" />}
        {list && list.length === 0 && <Text color="color.text.subtle">None yet. Handoffs you start are only visible to you.</Text>}
        {list?.map((h) => (
          <Inline key={h.id} space="space.150" alignBlock="center">
            <Button appearance="subtle" onClick={() => open(h.id)}>
              {h.subject.name}
            </Button>
            <Lozenge appearance={STATUS[h.status].appearance}>{STATUS[h.status].text}</Lozenge>
            <Text size="small" color="color.text.subtle">
              {REASONS.find((r) => r.id === h.reason)?.label}
              {h.lastDay ? ` · last day ${h.lastDay}` : ''} · {new Date(h.createdAt).toLocaleString()}
              {h.summary ? ` · ${h.summary.openWork} open items, ${h.summary.risks} risks` : ''}
            </Text>
          </Inline>
        ))}
      </Stack>
    </Stack>
  );
}

function NewHandoff({ onStarted }: { onStarted: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [person, setPerson] = useState<Person | null>(null);
  const [reason, setReason] = useState<HandoffReason>('leave');
  const [lastDay, setLastDay] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (person || query.trim().length < 2) {
      setPeople([]);
      return;
    }
    const t = setTimeout(() => {
      invoke('searchPeople', { query }).then((r) => ('error' in r ? setError(r.error) : setPeople(r.people)), (e: unknown) => setError(String(e)));
    }, 300);
    return () => clearTimeout(t);
  }, [query, person]);

  async function start() {
    if (!person) return;
    setBusy(true);
    setError(null);
    try {
      const r = await invoke('startHandoff', { accountId: person.accountId, reason, ...(lastDay ? { lastDay } : {}) });
      if ('error' in r) setError(r.error);
      else onStarted(r.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack space="space.200">
      <Heading size="small">Plan a handoff</Heading>
      <Stack space="space.075">
        <Text weight="medium">Who is handing over?</Text>
        {person ? (
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance="new">{person.name}</Lozenge>
            <Button appearance="subtle" onClick={() => setPerson(null)}>
              Change
            </Button>
          </Inline>
        ) : (
          <Box style={{ maxWidth: 360 }}>
            <Textfield placeholder="Search by name or email" value={query} onChange={(e) => setQuery((e.target as HTMLInputElement).value)} />
          </Box>
        )}
        {!person && people.length > 0 && (
          <Inline space="space.075" shouldWrap>
            {people.map((p) => (
              <Button key={p.accountId} onClick={() => setPerson(p)}>
                {p.name}
              </Button>
            ))}
          </Inline>
        )}
      </Stack>
      <Stack space="space.075">
        <Text weight="medium">Why?</Text>
        <Inline space="space.075" shouldWrap>
          {REASONS.map((r) => (
            <Button key={r.id} isSelected={reason === r.id} onClick={() => setReason(r.id)}>
              {r.label}
            </Button>
          ))}
        </Inline>
      </Stack>
      <Stack space="space.075">
        <Text weight="medium">Last day (optional)</Text>
        <Box style={{ maxWidth: 200 }}>
          <Textfield type="date" value={lastDay} onChange={(e) => setLastDay((e.target as HTMLInputElement).value)} />
        </Box>
      </Stack>
      {error && <Text color="color.text.danger">{error}</Text>}
      <Box>
        <Button appearance="primary" isDisabled={!person || busy} onClick={start}>
          {busy ? 'Starting…' : 'Build handoff pack'}
        </Button>
      </Box>
    </Stack>
  );
}

function HandoffDetail({ id, onBack, onOpen }: { id: string; onBack: () => void; onOpen: (id: string) => void }) {
  const [h, setH] = useState<HandoffView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rebuilding, setRebuilding] = useState(false);

  async function rebuild() {
    if (!h) return;
    setRebuilding(true);
    try {
      const r = await invoke('startHandoff', { accountId: h.subject.accountId, reason: h.reason, ...(h.lastDay ? { lastDay: h.lastDay } : {}) });
      if ('error' in r) setError(r.error);
      else onOpen(r.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setRebuilding(false);
    }
  }

  const drive = useCallback(async (cancelled: () => boolean) => {
    let cur = await invoke('getHandoff', { id });
    // Gathering steps, then the pack (seconds), then the AI part (usually under a minute; the server
    // reports it unavailable after 6 minutes, so this always ends).
    for (let i = 0; i < 250 && !cancelled(); i++) {
      if ('error' in cur) {
        setError(cur.error);
        return;
      }
      setH(cur);
      if (cur.status === 'gathering') cur = await invoke('handoffStep', { id });
      else if (cur.status === 'analysing' || (cur.status === 'ready' && cur.pack?.ai?.status === 'pending')) {
        await sleep(cur.status === 'analysing' ? 1500 : 2500);
        cur = await invoke('getHandoff', { id });
      } else return;
    }
  }, [id]);

  useEffect(() => {
    let stop = false;
    drive(() => stop).catch((e: unknown) => setError(String(e)));
    return () => {
      stop = true;
    };
  }, [drive]);

  return (
    <Stack space="space.300">
      <Box>
        <Button appearance="subtle" onClick={onBack}>
          ← All handoffs
        </Button>
      </Box>
      {error && <Text color="color.text.danger">{error}</Text>}
      {!h && !error && <Spinner label="Loading handoff" />}
      {h && (
        <>
          <Inline space="space.150" alignBlock="center">
            <Heading size="medium">Handoff: {h.subject.name}</Heading>
            <Lozenge appearance={STATUS[h.status].appearance}>{STATUS[h.status].text}</Lozenge>
            {(h.status === 'ready' || h.status === 'failed') && (
              <Button onClick={rebuild} isDisabled={rebuilding}>
                {rebuilding ? 'Starting…' : 'Rebuild'}
              </Button>
            )}
          </Inline>
          <Text color="color.text.subtle">
            {REASONS.find((r) => r.id === h.reason)?.label}
            {h.lastDay ? ` · last day ${h.lastDay}` : ''}
          </Text>
          <Stack space="space.075">
            {h.steps.map((s) => (
              <Inline key={s.id} space="space.100" alignBlock="center">
                <StepLozenge status={s.status === 'pending' && h.status === 'gathering' && h.steps.find((x) => x.status === 'pending')?.id === s.id ? 'running' : s.status} />
                <Text>{s.summary ?? s.error ?? stepLabel(s.id)}</Text>
                {s.ms !== undefined && <Text size="small" color="color.text.subtlest">{(s.ms / 1000).toFixed(1)} s</Text>}
              </Inline>
            ))}
            {h.status === 'analysing' && (
              <Inline space="space.100" alignBlock="center">
                <Spinner size="small" />
                <Text>Scoring successors and risks…</Text>
              </Inline>
            )}
            {h.status === 'ready' && h.updatedAt && <Text size="small" color="color.text.subtlest">Ready after {((Date.parse(h.updatedAt) - Date.parse(h.createdAt)) / 1000).toFixed(1)} s</Text>}
          </Stack>
          {h.status === 'failed' && <SectionMessage appearance="error" title="Analysis failed">{h.failure}</SectionMessage>}
          {h.pack && <PackView pack={h.pack} />}
        </>
      )}
    </Stack>
  );
}

function stepLabel(id: string): string {
  return { graph: 'Teamwork Graph', jira: 'Jira', knowledge: 'Page editors and teams', people: 'Possible successors', documents: 'Their comments and pages' }[id] ?? id;
}

function openItem(i: { url?: string; key?: string; type: string }) {
  if (i.url) router.open(i.url);
  else if (i.key && i.type === 'workItem') router.open({ target: 'issue', issueKey: i.key });
}

function PackView({ pack }: { pack: Pack }) {
  const jiraOnly = pack.sections.openWork.filter((i) => i.origin === 'jira').length;
  return (
    <Stack space="space.400">
      <AiSummary ai={pack.ai} />
      {pack.solo && (
        <SectionMessage appearance="information" title="Choose a teammate">
          <Text>{pack.soloHint}</Text>
        </SectionMessage>
      )}
      {jiraOnly > 0 && (
        <SectionMessage appearance="information" title={`${jiraOnly} item${jiraOnly === 1 ? '' : 's'} from Jira directly`}>
          <Text>Teamwork Graph is still indexing them, so Baton read them from Jira. They&apos;re marked below.</Text>
        </SectionMessage>
      )}

      <Stack space="space.150">
        <Heading size="small">Risks ({pack.risks.length})</Heading>
        {pack.risks.length === 0 && <Text color="color.text.subtle">No risks found.</Text>}
        {pack.risks.map((r) => (
          <Inline key={r.id} space="space.100" alignBlock="start">
            <Lozenge appearance={r.severity === 'high' ? 'removed' : r.severity === 'medium' ? 'moved' : 'default'}>{r.severity}</Lozenge>
            <Stack space="space.025">
              <Text weight="medium">{r.title}</Text>
              <Text size="small" color="color.text.subtle">
                {r.detail}
              </Text>
            </Stack>
          </Inline>
        ))}
      </Stack>

      {SECTIONS.map((s) => (
        <Stack key={s.id} space="space.150">
          <Heading size="small">
            {s.label} ({pack.sections[s.id].length})
          </Heading>
          {pack.gaps?.[s.id] && (
            <SectionMessage appearance="warning" title="This section may be incomplete">
              <Text>Couldn&apos;t load: {pack.gaps[s.id]!.join(', ')}. Rebuild the pack to try again.</Text>
            </SectionMessage>
          )}
          {pack.sections[s.id].length === 0 && !pack.gaps?.[s.id] && <Text color="color.text.subtle">{s.empty}</Text>}
          {pack.sections[s.id].map((item) => (
            <Box key={item.id} padding="space.150" backgroundColor="elevation.surface.sunken" style={{ borderRadius: 4 }}>
              <Stack space="space.100">
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge>{item.typeLabel}</Lozenge>
                  {item.key && <Text weight="medium">{item.key}</Text>}
                  <Button appearance="subtle" spacing="compact" onClick={() => openItem(item)} isDisabled={!item.url && !(item.key && item.type === 'workItem')}>
                    {item.title}
                  </Button>
                  {item.status && <Lozenge appearance="inprogress">{item.status}</Lozenge>}
                  {item.priority && <Text size="small">{item.priority}</Text>}
                  {item.dueAt && <Text size="small">Due {item.dueAt.slice(0, 10)}</Text>}
                </Inline>
                <Text size="small" color="color.text.subtle">
                  {item.why}
                  {item.originNote ? ` · ${item.originNote}` : ''}
                </Text>
                {item.needsSuccessor && item.successors.length === 0 && <Text size="small" color="color.text.subtlest">No suggestion: choose a teammate.</Text>}
                {item.successors.map((sug, n) => (
                  <Inline key={sug.accountId} space="space.075" alignBlock="center" shouldWrap>
                    <Text size="small" weight={n === 0 ? 'bold' : 'regular'}>
                      {n === 0 ? 'Suggested: ' : 'Or: '}
                      {sug.name}
                    </Text>
                    <Lozenge appearance={sug.confidence === 'high' ? 'success' : sug.confidence === 'medium' ? 'inprogress' : 'default'}>{sug.confidence}</Lozenge>
                    {sug.reasons.map((reason) => (
                      <Lozenge key={reason} appearance="default" isBold={false}>
                        {reason}
                      </Lozenge>
                    ))}
                  </Inline>
                ))}
              </Stack>
            </Box>
          ))}
        </Stack>
      ))}

      <Decisions ai={pack.ai} />

      <Stack space="space.100">
        <Heading size="xsmall">Sources</Heading>
        {pack.sources.map((src) => (
          <Text key={src.id} size="small" color={src.ok ? 'color.text.subtle' : 'color.text.danger'}>
            {src.label}: {src.ok ? `${src.count}` : `failed (${src.error ?? 'unknown error'})`}
            {src.unavailable ? `, ${src.unavailable} unavailable` : ''}
            {src.fallback ? ' · fallback' : ''}
          </Text>
        ))}
      </Stack>
    </Stack>
  );
}

function RefChips({ line }: { line: SummaryLine }) {
  return (
    <>
      {line.refs.map((r) => (
        <Lozenge key={`${r.kind}:${r.id}`} isBold={false} appearance={r.kind === 'risk' ? 'moved' : r.kind === 'decision' ? 'success' : 'default'}>
          {r.label.length > 40 ? `${r.label.slice(0, 39)}…` : r.label}
        </Lozenge>
      ))}
    </>
  );
}

function SummaryLines({ lines }: { lines: SummaryLine[] }) {
  return (
    <Stack space="space.100">
      {lines.map((l, n) => (
        <Inline key={n} space="space.075" alignBlock="center" shouldWrap>
          <Text>{l.text}</Text>
          <RefChips line={l} />
        </Inline>
      ))}
    </Stack>
  );
}

function aiCost(ai: PackAi): string {
  const tokens = ai.inputTokens + ai.outputTokens;
  return `${ai.calls.length} AI call${ai.calls.length === 1 ? '' : 's'} · ${tokens.toLocaleString()} tokens${ai.usd !== undefined ? ` · about $${ai.usd < 0.01 ? '0.01' : ai.usd.toFixed(2)}` : ''}`;
}

/** The grounded summary: every line cites the pack items, risks or decisions it is about. */
function AiSummary({ ai }: { ai?: PackAi }) {
  if (!ai) {
    return (
      <SectionMessage appearance="information" title="No AI summary yet">
        <Text>This pack was built before Baton added decisions and a summary. Rebuild it to add them.</Text>
      </SectionMessage>
    );
  }
  if (ai.status === 'pending') {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Reading their comments and pages for decisions, then writing a summary…</Text>
      </Inline>
    );
  }
  return (
    <Stack space="space.200">
      {ai.note && (
        <SectionMessage appearance={ai.status === 'unavailable' ? 'warning' : 'information'} title={ai.status === 'unavailable' ? 'AI summary unavailable' : 'Some AI results are missing'}>
          <Text>{ai.note} Everything else in the pack is complete.</Text>
        </SectionMessage>
      )}
      {ai.summary && (
        <Box padding="space.200" style={{ border: `1px solid ${token('color.border')}`, borderRadius: 4 }}>
          <Stack space="space.200">
            <Heading size="small">Summary</Heading>
            <SummaryLines lines={ai.summary.overview} />
            {ai.summary.risks.length > 0 && (
              <Stack space="space.100">
                <Heading size="xsmall">Before they leave</Heading>
                <SummaryLines lines={ai.summary.risks} />
              </Stack>
            )}
            <Text size="small" color="color.text.subtlest">
              Written by Forge LLM from this pack only; each line shows what it is about. {aiCost(ai)}
            </Text>
          </Stack>
        </Box>
      )}
    </Stack>
  );
}

function openSource(d: Decision) {
  if (d.url) router.open(d.url);
  else if (d.key) router.open({ target: 'issue', issueKey: d.key });
}

/** Decisions whose quote was found word for word in their own comments and pages. */
function Decisions({ ai }: { ai?: PackAi }) {
  if (!ai || ai.decisionsStatus === 'skipped') return null;
  return (
    <Stack space="space.150">
      <Heading size="small">Decisions ({ai.decisions.length})</Heading>
      {ai.status === 'pending' && <Text color="color.text.subtle">Looking for decisions…</Text>}
      {ai.decisionsStatus === 'failed' && <Text color="color.text.subtle">Decisions couldn&apos;t be extracted this time. Rebuild the pack to try again.</Text>}
      {ai.decisionsStatus === 'ok' && ai.decisions.length === 0 && (
        <Text color="color.text.subtle">{ai.documents ? `No decisions found in ${ai.documents} of their comments and pages.` : 'Baton found none of their comments or pages to read.'}</Text>
      )}
      {ai.decisions.map((d) => (
        <Box key={d.id} padding="space.150" backgroundColor="elevation.surface.sunken" style={{ borderRadius: 4 }}>
          <Stack space="space.100">
            <Text weight="medium">{d.decision}</Text>
            {d.rationale && (
              <Text size="small" color="color.text.subtle">
                Why: {d.rationale}
              </Text>
            )}
            <Box style={{ borderLeft: `2px solid ${token('color.border.bold')}`, paddingLeft: 8 }}>
              <Text size="small">
                <em>“{d.quote}”</em>
              </Text>
            </Box>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance="success">Verified quote</Lozenge>
              <Button appearance="subtle" spacing="compact" onClick={() => openSource(d)} isDisabled={!d.url && !d.key}>
                {d.sourceKind === 'comment' ? `Their comment on ${d.key}` : d.sourceTitle}
              </Button>
              {d.createdAt && <Text size="small" color="color.text.subtlest">{d.createdAt.slice(0, 10)}</Text>}
            </Inline>
          </Stack>
        </Box>
      ))}
      {ai.rejected > 0 && (
        <Text size="small" color="color.text.subtlest">
          {ai.rejected} suggested decision{ai.rejected === 1 ? ' was' : 's were'} left out: the quote couldn&apos;t be found word for word in something they wrote.
        </Text>
      )}
    </Stack>
  );
}
