import { describe, expect, it } from 'vitest';
import type { Decision } from '../src/core/handoff';
import { buildPack } from '../src/core/pack';
import { summaryInput, verifySummary } from '../src/core/summaryGrounding';
import { demoContext, NOW } from './handoffContext';

const pack = buildPack(demoContext(), { now: NOW, lastDay: '2026-12-18' });
const decision: Decision = { id: 'd1', decision: 'Retries are capped at three.', quote: 'we cap retries at three attempts', sourceId: 'comment:C1', sourceKind: 'comment', sourceTitle: 'Retry', key: 'PHX-5' };
const input = summaryInput(pack, [decision], 'Going on leave');

describe('summaryInput', () => {
  it('gives the model short refs for items, risks and decisions, and no ids', () => {
    const data = input.data as { items: Array<{ ref: string; key?: string }>; risks: Array<{ ref: string; items: string[] }>; decisions: Array<{ ref: string }> };
    expect(data.items[0].ref).toBe('I1');
    expect(data.risks[0].ref).toBe('R1');
    expect(data.decisions).toEqual([{ ref: 'D1', decision: 'Retries are capped at three.', source: 'PHX-5' }]);
    expect(JSON.stringify(input.data)).not.toContain('ari:cloud');
    expect(input.refs.get('D1')).toEqual({ kind: 'decision', id: 'd1', label: 'Retries are capped at three.' });
    // Risks point at item refs, never raw ids.
    for (const r of data.risks) for (const i of r.items) expect(i).toMatch(/^I\d+$/);
  });

  it('includes the reason and last day, and counts teams instead of listing them', () => {
    expect(input.data).toMatchObject({ person: 'Sam Rivera', reason: 'Going on leave', lastDay: '2026-12-18' });
    const items = (input.data as { items: Array<{ type: string }> }).items;
    expect(items.some((i) => i.type === 'Team')).toBe(false);
  });
});

describe('verifySummary', () => {
  const firstKey = (input.data as { items: Array<{ key?: string }> }).items.find((i) => i.key)!.key!;

  it('keeps cited lines and resolves their refs', () => {
    const out = verifySummary({ overview: [{ text: `${firstKey} is due soon and is the top item.`, refs: ['I1', 'R1'] }], risks: [{ text: 'Decide who owns the retries.', refs: ['D1'] }] }, input);
    expect(out.dropped).toEqual([]);
    expect(out.overview[0].refs.map((r) => r.kind)).toEqual(['item', 'risk']);
    expect(out.risks[0].refs[0]).toMatchObject({ kind: 'decision', id: 'd1' });
  });

  it('drops lines that cite nothing, cite unknown refs, or name work items not in the pack', () => {
    const out = verifySummary(
      {
        overview: [
          { text: 'No refs at all.', refs: [] },
          { text: 'Cites a ref that does not exist.', refs: ['I1', 'I999'] },
          { text: 'PHX-999 is also at risk.', refs: ['I1'] },
          { text: 'Fine line.', refs: ['I2'] },
          { text: '', refs: ['I1'] },
          'not an object',
        ],
      },
      input,
    );
    expect(out.overview.map((l) => l.text)).toEqual(['Fine line.']);
    expect(out.dropped).toEqual(['no-refs', 'unknown-ref', 'unknown-key', 'malformed', 'malformed']);
  });

  it('strips refs the model put in the text and caps the number of lines', () => {
    const many = Array.from({ length: 9 }, (_, n) => ({ text: `Line ${n} [I1, R1]`, refs: ['I1'] }));
    const out = verifySummary({ overview: many, risks: 'oops' }, input);
    expect(out.overview).toHaveLength(6);
    expect(out.overview[0].text).toBe('Line 0');
    expect(out.dropped).toEqual(['malformed']);
  });

  it('allows key-like tokens that appear in the data, like page titles', () => {
    const withAdr = summaryInput({ ...pack, sections: { ...pack.sections, knowledge: [{ ...pack.sections.knowledge[0], title: 'ADR-001: Retry policy' }] } }, []);
    expect(verifySummary({ overview: [{ text: 'ADR-001 records the retry policy.', refs: ['I1'] }] }, withAdr).overview).toHaveLength(1);
  });
});

describe('when the model sees only part of the work', () => {
  const item = pack.sections.openWork[0];
  const busy = {
    ...pack,
    sections: { ...pack.sections, openWork: Array.from({ length: 100 }, (_, i) => ({ ...item, id: `w${i}`, key: `PHX-${i + 1}` })) },
    limits: { openWork: 'Sam has about 2450 open work items. Baton read 100 of them, the earliest due dates first; the rest aren\'t included.' },
  };
  const line = (text: string) => ({ overview: [{ text, refs: ['I1'] }], risks: [] });

  it('says what is missing, with the totals', () => {
    const cut = summaryInput(busy, []);
    const said = (cut.data as { notEverything: string[] }).notEverything;
    // Seen on the site with the first wording: "This pack shows only 60 of 213 items". The pack lists them all.
    expect(said[0]).toMatch(/^You are shown 60 of the (\d+) items in this pack\. The pack itself lists all \1, and 100 of them are open work items\.$/);
    expect(said[1]).toContain('about 2450 open work items');
  });

  it('drops a line that counts the list instead (seen on the site: "60 open items")', () => {
    const cut = summaryInput(busy, []);
    expect(verifySummary(line('Sam has 60 open items across seven teams.'), cut)).toMatchObject({ overview: [], dropped: ['wrong-total'] });
    expect(verifySummary(line('Sam has about 2,450 open work items, and 100 open items are in this pack.'), cut).overview).toHaveLength(1);
    expect(verifySummary(line('Retries are in progress and due on Friday.'), cut).overview).toHaveLength(1);
  });

  it('leaves complete packs alone', () => {
    expect(input.data).not.toHaveProperty('notEverything');
    expect(verifySummary(line('Sam has 3 open items this week.'), input).overview).toHaveLength(1);
  });
});
