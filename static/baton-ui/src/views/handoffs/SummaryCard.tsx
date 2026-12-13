// The grounded AI summary. Every line cites the items, risks or decisions it is about; the citations are
// chips that jump to them. Long citation lists collapse to three.

import Heading from '@atlaskit/heading';
import { Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { useState } from 'react';
import type { PackAi, SummaryLine } from '../../../../../src/shared/defs';
import { Card, Chip, Skeleton } from './bits';

export type RevealTarget = { kind: 'item' | 'risk' | 'decision'; id: string };

const MAX_CHIPS = 3;

export function SummaryCard({ ai, name, reveal }: { ai?: PackAi; name: string; reveal: (t: RevealTarget) => void }) {
  if (!ai) {
    return (
      <SectionMessage appearance="information" title="No summary for this pack">
        <Text>This pack was built before Baton wrote summaries and looked for decisions. Rebuild it to add them.</Text>
      </SectionMessage>
    );
  }

  if (ai.status === 'pending') {
    return (
      <Card tone="accent">
        <Stack space="space.200">
          <Inline space="space.100" alignBlock="center">
            <Heading size="small" as="h2">
              Summary
            </Heading>
            <Spinner size="small" label="Writing the summary" />
          </Inline>
          <Text color="color.text.subtle">Reading {name}’s comments and pages for decisions, then writing a summary. The rest of the pack is ready to review below.</Text>
          <Stack space="space.150">
            <Skeleton width="92%" />
            <Skeleton width="78%" />
            <Skeleton width="85%" />
          </Stack>
        </Stack>
      </Card>
    );
  }

  const summary = ai.summary;
  return (
    <Stack space="space.200">
      {ai.note && (
        <SectionMessage appearance={ai.status === 'unavailable' ? 'warning' : 'information'} title={ai.status === 'unavailable' ? 'The summary isn’t available' : 'Part of the AI review is missing'}>
          <Text>{ai.note} Everything else in the pack is complete.</Text>
        </SectionMessage>
      )}
      {summary && (summary.overview.length > 0 || summary.risks.length > 0) && (
        <Card tone="accent">
          <Stack space="space.300">
            <Heading size="small" as="h2">
              Summary
            </Heading>
            <Lines lines={summary.overview} reveal={reveal} />
            {summary.risks.length > 0 && (
              <Stack space="space.150">
                <Heading size="xsmall" as="h3">
                  Watch out for
                </Heading>
                <Lines lines={summary.risks} reveal={reveal} />
              </Stack>
            )}
            <Text size="small" color="color.text.subtlest">
              Written by Forge LLM from this pack only. Each line links to what it’s about; lines that couldn’t be tied to the pack were left out.
            </Text>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}

function Lines({ lines, reveal }: { lines: SummaryLine[]; reveal: (t: RevealTarget) => void }) {
  return (
    <ul style={{ margin: 0, paddingInlineStart: 20 }}>
      <Stack space="space.150">
        {lines.map((l, n) => (
          <li key={n}>
            <Line line={l} reveal={reveal} />
          </li>
        ))}
      </Stack>
    </ul>
  );
}

function Line({ line, reveal }: { line: SummaryLine; reveal: (t: RevealTarget) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? line.refs : line.refs.slice(0, MAX_CHIPS);
  const hidden = line.refs.length - shown.length;
  return (
    <Stack space="space.075">
      <Text>{line.text}</Text>
      {line.refs.length > 0 && (
        <Inline space="space.050" shouldWrap>
          {shown.map((r) => (
            <Chip key={`${r.kind}:${r.id}`} onClick={() => reveal({ kind: r.kind, id: r.id })} label={`Go to ${r.kind === 'item' ? '' : `${r.kind}: `}${r.label}`}>
              {r.label}
            </Chip>
          ))}
          {hidden > 0 && (
            <Chip onClick={() => setAll(true)} label={`Show ${hidden} more references`}>
              +{hidden} more
            </Chip>
          )}
        </Inline>
      )}
    </Stack>
  );
}
