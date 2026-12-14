// "Plan a shadow" (a Forge modal showing this app with `extension.modal`): who should learn it, and the
// exact task Baton will create. Nothing is written until "Create task" is pressed.

import Button from '@atlaskit/button/new';
import { HelperMessage, Label } from '@atlaskit/form';
import Heading from '@atlaskit/heading';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import { token } from '@atlaskit/tokens';
import { view } from '@forge/bridge';
import { useEffect, useMemo, useState } from 'react';
import type { Person, ShadowPlan } from '../../../../../src/shared/defs';
import { invoke } from '../../api';
import { firstName, SHADOW_LABEL, shadowAdf } from '../../core';
import { AdfPreview } from './AdfPreview';
import { Skeleton } from '../handoffs/bits';
import { errorText } from '../handoffs/format';
import { PeopleSelect, personOption } from '../handoffs/PeopleSelect';
import { exposureText } from './format';
import type { ShadowCreated } from './hooks';

export function PlanShadow({ projectId, flagId }: { projectId: string; flagId: string }) {
  const [plan, setPlan] = useState<ShadowPlan | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [shadow, setShadow] = useState<Person | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    invoke('getShadowPlan', { projectId, flagId }).then(
      (r) => {
        if ('error' in r) return setLoadError(r.error);
        setPlan(r);
        setShadow(r.flag.candidates[0]?.person ?? null);
      },
      (e: unknown) => setLoadError(errorText(e)),
    );
  }, [projectId, flagId]);

  const close = (created?: ShadowCreated) => void view.close(created ? { created } : undefined);

  async function create() {
    if (!shadow) return;
    setCreating(true);
    setCreateError(null);
    try {
      const r = await invoke('planShadow', {
        projectId,
        flagId,
        accountId: shadow.accountId,
      });
      if ('error' in r) throw new Error(r.error);
      close({
        key: r.key,
        ...(r.url ? { url: r.url } : {}),
        ...(r.assignee ? { assignee: r.assignee.name } : {}),
        existing: r.existing,
        notes: r.notes,
      });
    } catch (e) {
      setCreateError(errorText(e));
      setCreating(false);
    }
  }

  const blocked = !plan || plan.blockers.length > 0 || !shadow;
  return (
    <div
      style={{
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: token('elevation.surface.overlay'),
      }}
    >
      <Box paddingInline="space.300" paddingBlockStart="space.300" paddingBlockEnd="space.200">
        <Heading size="medium" as="h1">
          Plan a shadow
        </Heading>
      </Box>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: `0 ${token('space.300')} ${token('space.200')}`,
        }}
      >
        {loadError ? (
          <SectionMessage appearance="error" title="Baton couldn’t prepare the shadow">
            <Text>{loadError} Nothing was changed.</Text>
          </SectionMessage>
        ) : !plan ? (
          <Stack space="space.150">
            <Skeleton width="70%" />
            <Skeleton width="55%" />
          </Stack>
        ) : (
          <Body plan={plan} shadow={shadow} setShadow={setShadow} />
        )}
      </div>
      <Box
        paddingInline="space.300"
        paddingBlock="space.200"
        style={{
          borderTop: `${token('border.width')} solid ${token('color.border')}`,
        }}
      >
        <Stack space="space.150">
          {createError && (
            <SectionMessage appearance="error" title="The task wasn’t created">
              <Text>{createError}</Text>
            </SectionMessage>
          )}
          <Inline space="space.100" alignBlock="center" spread="space-between">
            <Text size="small" color="color.text.subtle">
              {plan ? `Created as you, ${plan.by.name}. Jira tells ${shadow ? firstName(shadow.name) : 'the assignee'} as usual.` : ''}
            </Text>
            <Inline space="space.100">
              <Button appearance="subtle" onClick={() => close()} isDisabled={creating}>
                Cancel
              </Button>
              {!loadError && (
                <Button appearance="primary" onClick={create} isDisabled={blocked} isLoading={creating}>
                  Create task
                </Button>
              )}
            </Inline>
          </Inline>
        </Stack>
      </Box>
    </div>
  );
}

function Body({ plan, shadow, setShadow }: { plan: ShadowPlan; shadow: Person | null; setShadow: (p: Person | null) => void }) {
  const f = plan.flag;
  const suggestions = useMemo(() => f.candidates.map((c) => personOption(c.person, c.reasons.join(' · '))), [f.candidates]);
  const description = useMemo(
    () =>
      shadowAdf(f, {
        shadow: shadow ?? { accountId: '', name: 'The shadow' },
        by: plan.by,
        ref: '········',
      }),
    [f, shadow, plan.by],
  );
  const where = f.kind === 'epic' ? `${plan.project.name}, under ${f.key}` : plan.project.name;

  return (
    <Stack space="space.300">
      {plan.blockers.length > 0 && (
        <SectionMessage appearance="warning" title="This shadow can’t be created">
          <Stack space="space.050">
            {plan.blockers.map((b) => (
              <Text key={b}>{b}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}
      <Stack space="space.100">
        <Text>
          <strong>{f.title}</strong>
          {f.key ? ` (${f.key})` : ''}
        </Text>
        <Text color="color.text.subtle">{exposureText(f)}.</Text>
        <Text>Baton creates one task so a second person learns it from {f.holder.name}. Nothing else changes.</Text>
      </Stack>

      <Stack space="space.050">
        <Label htmlFor="shadow-person" id="shadow-person-label">
          Who should shadow
        </Label>
        <Box style={{ maxWidth: 420 }}>
          <PeopleSelect
            inputId="shadow-person"
            labelId="shadow-person-label"
            value={shadow}
            onChange={setShadow}
            suggestions={suggestions}
            suggestionsLabel="Already near this work"
            exclude={f.holder.accountId}
            placeholder="Search by name"
            describedBy="shadow-person-help"
          />
        </Box>
        <HelperMessage>
          <span id="shadow-person-help">
            {suggestions.length
              ? 'Suggestions work on related items and don’t already hold things alone.'
              : `Nobody else works near this yet. Choose a teammate who could cover for ${firstName(f.holder.name)}.`}
          </span>
        </HelperMessage>
      </Stack>

      <Stack space="space.100">
        <Heading size="xsmall" as="h2">
          The task
        </Heading>
        <dl
          style={{
            display: 'grid',
            gridTemplateColumns: 'max-content 1fr',
            gap: `${token('space.050')} ${token('space.200')}`,
            margin: 0,
          }}
        >
          <Term>Summary</Term>
          <Value>{plan.summary}</Value>
          <Term>Where</Term>
          <Value>
            {where}
            {plan.issueType ? ` · ${plan.issueType}` : ''}
          </Value>
          <Term>Assigned to</Term>
          <Value>{shadow?.name ?? 'Choose someone'}</Value>
          <Term>Label</Term>
          <Value>{SHADOW_LABEL}</Value>
        </dl>
        <Box
          padding="space.150"
          style={{
            border: `${token('border.width')} solid ${token('color.border')}`,
            borderRadius: token('radius.medium'),
            maxHeight: 300,
            overflowY: 'auto',
          }}
        >
          <AdfPreview doc={description} label="Task description" />
        </Box>
      </Stack>
    </Stack>
  );
}

const Term = ({ children }: { children: React.ReactNode }) => (
  <dt>
    <Text size="small" color="color.text.subtle">
      {children}
    </Text>
  </dt>
);
const Value = ({ children }: { children: React.ReactNode }) => (
  <dd style={{ margin: 0 }}>
    <Text size="small">{children}</Text>
  </dd>
);
