// Decisions whose quote Baton found word for word in something the person wrote, with the source.

import { Checkbox } from '@atlaskit/checkbox';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import { token } from '@atlaskit/tokens';
import Tooltip from '@atlaskit/tooltip';
import type { Decision, PackAi } from '../../../../../src/shared/defs';
import { ProductLink, ScreenReaderOnly } from './bits';
import { formatWhen, plural } from './format';
import { CheckCircleIcon } from '../../icons';

interface Props {
  ai?: PackAi;
  name: string;
  include: Record<string, boolean>;
  domId: (d: Decision) => string;
  highlighted?: string;
  onInclude: (id: string, include: boolean) => void;
}

export function DecisionList({ ai, name, include, domId, highlighted, onInclude }: Props) {
  if (!ai || ai.decisionsStatus === 'skipped') return <Text color="color.text.subtle">Rebuild the pack to look for decisions.</Text>;
  if (ai.status === 'pending') return <Text color="color.text.subtle">Looking for decisions in {name}’s comments and pages…</Text>;
  if (ai.decisionsStatus === 'failed') return <Text color="color.text.subtle">Decisions couldn’t be read this time. Rebuild the pack to try again.</Text>;

  return (
    <Stack space="space.200">
      {ai.decisions.length === 0 && (
        <Text color="color.text.subtle">{ai.documents ? `No decisions found in ${plural(ai.documents, 'comment or page', 'comments and pages')} ${name} wrote.` : `Baton found no comments or pages ${name} wrote.`}</Text>
      )}
      {ai.decisions.length > 0 && (
        <Box as="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {ai.decisions.map((d) => (
            <DecisionRow key={d.id} d={d} name={name} domId={domId(d)} included={include[d.id] ?? true} highlighted={highlighted === d.id} onInclude={(v) => onInclude(d.id, v)} />
          ))}
        </Box>
      )}
      {ai.rejected > 0 && (
        <Text size="small" color="color.text.subtlest">
          {plural(ai.rejected, 'suggested decision was', 'suggested decisions were')} left out because the quote couldn’t be found word for word in something {name} wrote.
        </Text>
      )}
    </Stack>
  );
}

function DecisionRow({ d, name, domId, included, highlighted, onInclude }: { d: Decision; name: string; domId: string; included: boolean; highlighted: boolean; onInclude: (v: boolean) => void }) {
  const source = d.sourceKind === 'comment' ? `${name}’s comment on ${d.key ?? d.sourceTitle}` : d.sourceTitle;
  return (
    <Box
      as="li"
      id={domId}
      tabIndex={-1}
      style={{
        paddingBlock: token('space.200'),
        paddingInline: token('space.100'),
        borderTop: `${token('border.width')} solid ${token('color.border')}`,
        background: highlighted ? token('color.background.selected') : undefined,
        borderRadius: highlighted ? token('radius.small') : undefined,
        transition: 'background 300ms',
        outline: 'none',
      }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: token('space.200') }}>
        <Box paddingBlockStart="space.025">
          <Checkbox isChecked={included} onChange={(e) => onInclude(e.currentTarget.checked)} label={<ScreenReaderOnly>Pass on the decision: {d.decision}</ScreenReaderOnly>} />
        </Box>
        <Stack space="space.100">
          <Text weight="semibold" color={included ? 'color.text' : 'color.text.subtlest'}>
            {d.decision}
          </Text>
          {d.rationale && (
            <Text size="small" color="color.text.subtle">
              Why: {d.rationale}
            </Text>
          )}
          <div style={{ margin: 0, paddingInlineStart: token('space.150'), borderInlineStart: `${token('border.width.selected')} solid ${token('color.border.brand')}` }}>
            <Text size="small" color="color.text.subtle">
              “{d.quote}”
            </Text>
          </div>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Tooltip content={`Baton found these exact words in ${source}.`}>
              {(props) => (
                <span {...props} tabIndex={0} style={{ display: 'inline-flex', alignItems: 'center', gap: token('space.050'), color: token('color.text.success'), font: token('font.body.small'), fontWeight: token('font.weight.medium') }}>
                  <CheckCircleIcon label="" color={token('color.icon.success')} size="small" />
                  Verified quote
                </span>
              )}
            </Tooltip>
            <Text size="small" color="color.text.subtlest">
              ·
            </Text>
            <Text size="small">
              <ProductLink target={d}>{source}</ProductLink>
            </Text>
            {d.createdAt && (
              <Text size="small" color="color.text.subtlest">
                · {formatWhen(d.createdAt)}
              </Text>
            )}
          </Inline>
        </Stack>
      </div>
    </Box>
  );
}
