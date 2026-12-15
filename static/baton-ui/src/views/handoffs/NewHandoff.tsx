// The new-handoff wizard: who, why, and (optionally) their last day. One question per step.

import Button from '@atlaskit/button/new';
import { DatePicker } from '@atlaskit/datetime-picker';
import { ErrorMessage, HelperMessage } from '@atlaskit/form';
import Heading from '@atlaskit/heading';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import { ProgressTracker, type Stage } from '@atlaskit/progress-tracker';
import { RadioGroup } from '@atlaskit/radio';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { HandoffReason, Person } from '../../../../../src/shared/defs';
import { invoke } from '../../api';
import { firstName, REASONS } from '../../core';
import { Card } from './bits';
import { errorText, formatDay, fromToday, REASON_HINT, REASON_LABEL } from './format';
import { personOption, PeopleSelect } from './PeopleSelect';

const STEPS = ['Person', 'Reason', 'Last day'] as const;

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function NewHandoff({ onStarted, onCancel }: { onStarted: (id: string) => void; onCancel: () => void }) {
  const [step, setStep] = useState(0);
  const [me, setMe] = useState<Person | null>(null);
  const [meFailed, setMeFailed] = useState(false);
  const [person, setPerson] = useState<Person | null>(null);
  const [reason, setReason] = useState<HandoffReason>('leave');
  const [lastDay, setLastDay] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLSpanElement>(null);
  const first = useRef(true);

  // Default to the signed-in user: most people plan their own handoff.
  useEffect(() => {
    invoke('getMe').then(
      (r) => {
        if ('error' in r) return setMeFailed(true);
        setMe(r);
        setPerson((p) => p ?? r);
      },
      () => setMeFailed(true),
    );
  }, []);

  // Move focus to each new step's question, so keyboard and screen reader users land in the right place.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
  }, [step]);

  const name = person ? (person.accountId === me?.accountId ? 'you' : firstName(person.name)) : 'them';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (step === 0 && !person) {
      setTouched(true);
      return;
    }
    if (step < STEPS.length - 1) {
      setStep(step + 1);
      return;
    }
    if (!person) return;
    setBusy(true);
    setError(null);
    try {
      const r = await invoke('startHandoff', { accountId: person.accountId, reason, ...(lastDay ? { lastDay } : {}) });
      if ('error' in r) setError(r.error);
      else onStarted(r.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const stages: Stage[] = STEPS.map((label, n) => ({
    id: label,
    label,
    percentageComplete: n < step ? 100 : 0,
    status: n < step ? 'visited' : n === step ? 'current' : 'unvisited',
    ...(n < step ? { onClick: () => setStep(n) } : { noLink: true }),
  }));

  return (
    <Stack space="space.400">
      <Stack space="space.100">
        <Heading size="large" as="h2">
          Plan a handoff
        </Heading>
        <Text color="color.text.subtle">Three quick questions. Then Baton gathers everything they own; nothing changes in Jira or Confluence until you approve it.</Text>
      </Stack>

      <Box style={{ maxWidth: 560 }}>
        <ProgressTracker label="Handoff setup" items={stages} spacing="cozy" />
      </Box>

      <form onSubmit={submit} noValidate>
        <Box style={{ maxWidth: 560 }}>
          <Card>
            <Stack space="space.300">
              {step === 0 && (
                <Stack space="space.100">
                  <Heading size="medium" as="h3" id="step-title">
                    <span ref={heading} tabIndex={-1} style={{ outline: 'none' }}>
                      Who is handing over?
                    </span>
                  </Heading>
                  <PeopleSelect
                    inputId="handoff-person"
                    labelId="step-title"
                    value={person}
                    onChange={(p) => {
                      setPerson(p);
                      setTouched(true);
                    }}
                    suggestions={me ? [personOption(me, 'You')] : []}
                    suggestionsLabel="You"
                    isInvalid={touched && !person}
                    autoFocus
                    describedBy="handoff-person-help"
                  />
                  {touched && !person ? (
                    <ErrorMessage>Choose who is handing over.</ErrorMessage>
                  ) : (
                    <HelperMessage>
                      <span id="handoff-person-help">{meFailed ? 'Jira didn’t say who you are, so search for the person, yourself included.' : 'You can plan your own handoff or a teammate’s.'} Baton only reads what you can see.</span>
                    </HelperMessage>
                  )}
                </Stack>
              )}

              {step === 1 && (
                <Stack space="space.150">
                  <Heading size="medium" as="h3" id="reason-title">
                    <span ref={heading} tabIndex={-1} style={{ outline: 'none' }}>
                      What’s happening?
                    </span>
                  </Heading>
                  <RadioGroup
                    labelId="reason-title"
                    value={reason}
                    onChange={(e) => setReason(e.currentTarget.value as HandoffReason)}
                    options={REASONS.map((r) => ({
                      value: r.id,
                      name: 'reason',
                      label: (
                        <Stack space="space.0">
                          <Text weight="medium">{REASON_LABEL[r.id]}</Text>
                          <Text size="small" color="color.text.subtle">
                            {REASON_HINT[r.id]}
                          </Text>
                        </Stack>
                      ),
                    }))}
                  />
                </Stack>
              )}

              {step === 2 && (
                <Stack space="space.100">
                  <Heading size="medium" as="h3" id="day-title">
                    <span ref={heading} tabIndex={-1} style={{ outline: 'none' }}>
                      When is {name === 'you' ? 'your' : `${name}’s`} last day?
                    </span>
                  </Heading>
                  <Box style={{ maxWidth: 240 }}>
                    <DatePicker
                      id="handoff-last-day"
                      value={lastDay}
                      onChange={setLastDay}
                      minDate={todayIso()}
                      shouldShowCalendarButton
                      inputLabelId="day-title"
                      openCalendarLabel="open calendar"
                      clearControlLabel="Clear last day"
                      placeholder="Select a date"
                    />
                  </Box>
                  <HelperMessage>{lastDay ? `${formatDay(lastDay)}, ${fromToday(lastDay)}. Work due after this day is flagged.` : 'Optional: skip it if there’s no date yet. With a date, work due after it is flagged.'}</HelperMessage>
                  <Box paddingBlockStart="space.200">
                    <Text color="color.text.subtle">
                      Baton will read {name === 'you' ? 'your' : `${name}’s`} open work, pull requests, pages, goals and meetings as you, suggest who takes each one over, and look for decisions in what {name === 'you' ? 'you' : 'they'} wrote. It usually takes under a minute.
                    </Text>
                  </Box>
                </Stack>
              )}

              {error && <ErrorMessage>{error}</ErrorMessage>}

              <Inline space="space.100" spread="space-between">
                <Button appearance="subtle" onClick={onCancel}>
                  Cancel
                </Button>
                <Inline space="space.100">
                  {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
                  <Button appearance="primary" type="submit" isLoading={busy}>
                    {step < STEPS.length - 1 ? 'Next' : 'Build handoff pack'}
                  </Button>
                </Inline>
              </Inline>
            </Stack>
          </Card>
        </Box>
      </form>
    </Stack>
  );
}
