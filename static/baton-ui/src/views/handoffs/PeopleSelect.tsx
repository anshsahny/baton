// A people picker: Baton's suggestions first, then anyone the signed-in user can find in Jira.

import { Inline, Stack, Text } from '@atlaskit/primitives';
import { AsyncSelect } from '@atlaskit/select';
import { useMemo, useRef, useState } from 'react';
import type { Person } from '../../../../../src/shared/defs';
import { invoke } from '../../api';
import { Initials } from './bits';
import { errorText } from './format';

export interface PersonOption {
  label: string;
  value: string;
  person: Person;
  /** Why this person: shown under the name in the menu. */
  detail?: string;
}

interface Group {
  label: string;
  options: PersonOption[];
}

export const personOption = (person: Person, detail?: string): PersonOption => ({ label: person.name, value: person.accountId, person, ...(detail ? { detail } : {}) });

interface Props {
  inputId?: string;
  /** Accessible name when there is no visible label. */
  label?: string;
  /** The id of a visible element that names the field. */
  labelId?: string;
  value: Person | null;
  onChange: (person: Person | null) => void;
  /** Shown before the user types. */
  suggestions?: PersonOption[];
  suggestionsLabel?: string;
  /** Never offered (the person handing over). */
  exclude?: string;
  spacing?: 'compact' | 'default';
  isClearable?: boolean;
  isInvalid?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  describedBy?: string;
}

export function PeopleSelect({ inputId, label, labelId, value, onChange, suggestions = [], suggestionsLabel = 'Suggested', exclude, spacing = 'default', isClearable, isInvalid, placeholder = 'Search by name', autoFocus, describedBy }: Props) {
  const timer = useRef<number | undefined>(undefined);
  const [searchError, setSearchError] = useState<string | null>(null);
  const initial = useMemo<Group[]>(() => (suggestions.length ? [{ label: suggestionsLabel, options: suggestions }] : []), [suggestions, suggestionsLabel]);

  // Debounced: AsyncSelect ignores answers to superseded inputs, so earlier promises can stay pending.
  const loadOptions = (input: string) =>
    new Promise<Group[]>((resolve) => {
      window.clearTimeout(timer.current);
      if (input.trim().length < 2) {
        resolve(initial);
        return;
      }
      timer.current = window.setTimeout(async () => {
        try {
          const r = await invoke('searchPeople', { query: input.trim() });
          if ('error' in r) throw new Error(r.error);
          setSearchError(null);
          const suggested = new Set(suggestions.map((s) => s.value));
          const matches = suggestions.filter((s) => s.label.toLowerCase().includes(input.trim().toLowerCase()));
          const others = r.people.filter((p) => p.accountId !== exclude && !suggested.has(p.accountId)).map((p) => personOption(p));
          resolve([...(matches.length ? [{ label: suggestionsLabel, options: matches }] : []), ...(others.length ? [{ label: 'People', options: others }] : [])]);
        } catch (e) {
          setSearchError(errorText(e));
          resolve([]);
        }
      }, 250);
    });

  return (
    <AsyncSelect<PersonOption, false>
      inputId={inputId}
      label={label}
      labelId={labelId}
      descriptionId={describedBy}
      spacing={spacing}
      cacheOptions
      defaultOptions={initial}
      loadOptions={loadOptions}
      value={value ? personOption(value) : null}
      onChange={(o) => onChange(o ? o.person : null)}
      isClearable={isClearable}
      clearControlLabel={label ? `Clear ${label[0].toLowerCase()}${label.slice(1)}` : 'Clear'}
      isInvalid={isInvalid}
      placeholder={placeholder}
      autoFocus={autoFocus}
      menuPlacement="auto"
      noOptionsMessage={({ inputValue }) => (searchError ? `Couldn’t search people: ${searchError}` : inputValue.trim().length < 2 ? 'Type a name to search' : 'No one found')}
      loadingMessage={() => 'Searching…'}
      formatOptionLabel={(o, meta) =>
        meta.context === 'menu' ? (
          <Inline space="space.100" alignBlock="center">
            <Initials name={o.person.name} size="small" />
            <Stack space="space.0">
              <Text>{o.label}</Text>
              {o.detail && (
                <Text size="small" color="color.text.subtle">
                  {o.detail}
                </Text>
              )}
            </Stack>
          </Inline>
        ) : (
          <Inline space="space.075" alignBlock="center">
            <Initials name={o.person.name} size="small" />
            <Text>{o.label}</Text>
          </Inline>
        )
      }
    />
  );
}
