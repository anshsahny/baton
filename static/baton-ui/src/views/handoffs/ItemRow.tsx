// One pack item: include it or not, who takes it over, and why Baton suggested them.

import { Checkbox } from '@atlaskit/checkbox';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import { token } from '@atlaskit/tokens';
import type { Person } from '../../../../../src/shared/defs';
import type { EffectiveItem, PackItem, Risk } from '../../core';
import { Chip, ProductLink, ScreenReaderOnly } from './bits';
import { CONFIDENCE, formatDay } from './format';
import { personOption, PeopleSelect } from './PeopleSelect';
import { WarningIcon } from '../../icons';

/** Graph statuses arrive in capitals (`OPEN`); pages are all `CURRENT`, which says nothing. */
function displayStatus(status?: string): string | undefined {
  if (!status || status === 'CURRENT') return undefined;
  return status === status.toUpperCase() ? status[0] + status.slice(1).toLowerCase() : status;
}

export function itemLabel(item: PackItem): string {
  return item.key ? `${item.key} ${item.title}` : item.title;
}

interface Props {
  item: PackItem;
  domId: string;
  state?: EffectiveItem;
  risks: Risk[];
  subjectId: string;
  highlighted: boolean;
  onInclude: (include: boolean) => void;
  onSuccessor: (person: Person | null) => void;
}

export function ItemRow({ item, domId, state, risks, subjectId, highlighted, onInclude, onSuccessor }: Props) {
  const include = state?.include ?? false;
  const successor = state?.successor ?? null;
  const chosen = successor ? item.successors.find((s) => s.accountId === successor.accountId) : undefined;
  const meta = [item.typeLabel, displayStatus(item.status), item.dueAt && `Due ${formatDay(item.dueAt.slice(0, 10))}`, item.priority].filter(Boolean).join(' · ');
  const worst = risks.find((r) => r.severity === 'high') ?? risks[0];

  return (
    <Box
      as="li"
      id={domId}
      tabIndex={-1}
      style={{
        paddingBlock: token('space.200'),
        paddingInline: token('space.100'),
        borderTop: `${token('border.width')} solid ${token('color.border')}`,
        borderRadius: highlighted ? token('radius.small') : undefined,
        background: highlighted ? token('color.background.selected') : undefined,
        transition: 'background 300ms',
        outline: 'none',
      }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: state ? 'auto minmax(0, 1fr) minmax(220px, 320px)' : 'minmax(0, 1fr)', columnGap: token('space.200'), alignItems: 'start' }}>
        {state && (
          <Box paddingBlockStart="space.025">
            <Checkbox isChecked={include} onChange={(e) => onInclude(e.currentTarget.checked)} label={<ScreenReaderOnly>Hand over {itemLabel(item)}</ScreenReaderOnly>} />
          </Box>
        )}
        <Stack space="space.050">
          <Inline space="space.100" alignBlock="baseline" shouldWrap>
            {item.key && (
              <Text weight="semibold" color={include || !state ? 'color.text.subtle' : 'color.text.subtlest'}>
                {item.key}
              </Text>
            )}
            <span style={{ color: include || !state ? undefined : token('color.text.subtlest') }}>
              <ProductLink target={item}>{item.title}</ProductLink>
            </span>
          </Inline>
          <Text size="small" color="color.text.subtle">
            {meta}
          </Text>
          <Text size="small" color="color.text.subtlest">
            {item.why}
            {item.originNote ? ` · ${item.originNote}` : ''}
          </Text>
          {worst && (
            <Inline space="space.050" alignBlock="center">
              <WarningIcon label="" color={token(worst.severity === 'high' ? 'color.icon.danger' : 'color.icon.warning')} size="small" />
              <Text size="small" color={worst.severity === 'high' ? 'color.text.danger' : 'color.text.warning'}>
                {worst.title}
                {risks.length > 1 ? ` and ${risks.length - 1} more` : ''}
              </Text>
            </Inline>
          )}
        </Stack>
        {state && (
          <Stack space="space.075">
            {include ? (
              <>
                <PeopleSelect
                  label={`Successor for ${itemLabel(item)}`}
                  spacing="compact"
                  value={successor}
                  onChange={onSuccessor}
                  suggestions={item.successors.map((s) => personOption({ accountId: s.accountId, name: s.name }, [CONFIDENCE[s.confidence], ...s.reasons.slice(0, 2)].join(' · ')))}
                  suggestionsLabel="Suggested by Baton"
                  exclude={subjectId}
                  isClearable
                  placeholder="Choose a successor"
                />
                {chosen ? (
                  <Inline space="space.050" shouldWrap>
                    <Chip>{CONFIDENCE[chosen.confidence]}</Chip>
                    {chosen.reasons.slice(0, 2).map((r) => (
                      <Chip key={r} title={r}>
                        {r}
                      </Chip>
                    ))}
                  </Inline>
                ) : successor ? (
                  <Inline space="space.050">
                    <Chip>Chosen by you</Chip>
                  </Inline>
                ) : (
                  <Text size="small" color="color.text.warning">
                    {item.successors.length ? 'Choose who takes this over.' : 'No suggestion: choose who takes this over.'}
                  </Text>
                )}
              </>
            ) : (
              <Box paddingBlockStart="space.050">
                <Text size="small" color="color.text.subtlest">
                  Not handed over
                </Text>
              </Box>
            )}
          </Stack>
        )}
      </div>
    </Box>
  );
}
