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
