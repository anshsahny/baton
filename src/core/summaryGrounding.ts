// Grounding for the pack summary: the model sees only the structured pack, with short refs (I1, R1, D1),
// and every line it writes must cite refs that exist. Lines that cite nothing, cite unknown refs, or name
// a work item that isn't in the pack are dropped, and so are lines that state a wrong total of open items
// when the model saw only part of the work. Pure: no Forge imports.

import type { Decision, Pack, PackItem, SummaryLine, SummaryRef } from './handoff';
import { SECTIONS } from './handoff';
import { clip } from './text';

export const MAX_SUMMARY_ITEMS = 60;
const ISSUE_KEY = /\b[A-Z][A-Z0-9_]+-\d+\b/g;
const MAX_LINE_CHARS = 320;

export interface SummaryInput {
  refs: Map<string, SummaryRef>;
  /** Key-like tokens (PHX2-10, ADR-001) in the data: the only ones a line may name. */
  keys: Set<string>;
  data: Record<string, unknown>;
  /** Set when the model sees only part of the work: the only totals of open items a line may state. */
  openTotals?: Set<number>;
}

const numbersIn = (s: string) => (s.match(/\d[\d,]*/g) ?? []).map((n) => Number(n.replace(/,/g, '')));
const OPEN_TOTAL = /\b(\d[\d,]*)\s+open\s+(?:work\s+)?items?\b/gi;

const itemLabel = (i: PackItem) => i.key ?? i.title;

export function summaryInput(pack: Pack, decisions: readonly Decision[], reason?: string): SummaryInput {
  const refs = new Map<string, SummaryRef>();
  const keys = new Set<string>();
  const itemRef = new Map<string, string>();
  const items: Array<Record<string, unknown>> = [];
  let teams = 0;
  let inPack = 0;
  for (const s of SECTIONS) {
    for (const i of pack.sections[s.id]) {
      if (i.key) keys.add(i.key);
      if (i.type === 'team') {
        teams++;
        continue;
      }
      inPack++;
      if (items.length >= MAX_SUMMARY_ITEMS) continue;
      const ref = `I${items.length + 1}`;
      refs.set(ref, { kind: 'item', id: i.id, label: itemLabel(i) });
      itemRef.set(i.id, ref);
      const top = i.successors[0];
      items.push({
        ref,
        section: s.label,
        type: i.typeLabel,
        ...(i.key ? { key: i.key } : {}),
        title: i.title,
        ...(i.status ? { status: i.status } : {}),
        ...(i.dueAt ? { due: i.dueAt.slice(0, 10) } : {}),
        ...(i.needsSuccessor ? { suggestedSuccessor: top ? `${top.name} (${top.confidence} confidence)` : 'none found' } : {}),
      });
    }
  }
  const risks = pack.risks.map((r, n) => {
    const ref = `R${n + 1}`;
    refs.set(ref, { kind: 'risk', id: r.id, label: r.title });
    return { ref, severity: r.severity, title: r.title, detail: r.detail, items: r.itemIds.map((id) => itemRef.get(id)).filter(Boolean) };
  });
  const decided = decisions.map((d, n) => {
    const ref = `D${n + 1}`;
    refs.set(ref, { kind: 'decision', id: d.id, label: clip(d.decision, 80).text });
    return { ref, decision: d.decision, ...(d.rationale ? { why: d.rationale } : {}), source: d.key ?? d.sourceTitle };
  });
  const openWork = pack.sections.openWork.length;
  const notEverything = [...(inPack > items.length ? [`You are shown ${items.length} of the ${inPack} items in this pack. The pack itself lists all ${inPack}, and ${openWork} of them are open work items.`] : []), ...Object.values(pack.limits ?? {})];
  const data = {
    person: pack.subject.name,
    ...(reason ? { reason } : {}),
    ...(pack.lastDay ? { lastDay: pack.lastDay } : {}),
    today: pack.builtAt.slice(0, 10),
    ...(teams ? { teams } : {}),
    ...(pack.solo ? { note: 'No possible successor was found: someone has to choose a teammate.' } : {}),
    ...(notEverything.length ? { notEverything } : {}),
    items,
    risks,
    decisions: decided,
  };
  for (const k of JSON.stringify(data).match(ISSUE_KEY) ?? []) keys.add(k);
  const openTotals = notEverything.length ? new Set([openWork, ...numbersIn(pack.limits?.openWork ?? '')]) : undefined;
  return { refs, keys, data, ...(openTotals ? { openTotals } : {}) };
}

export type LineDrop = 'malformed' | 'no-refs' | 'unknown-ref' | 'unknown-key' | 'wrong-total';

/** Refs the model put in the text anyway: "[I3]", "(R1, R2)", "I3:". */
const INLINE_REFS = /\s*[[(]\s*(?:[IRD]\d+\s*,?\s*)+[\])]|\b[IRD]\d+:\s*/g;

function verifyLines(raw: unknown, input: SummaryInput, max: number, drops: LineDrop[]): SummaryLine[] {
  if (!Array.isArray(raw)) {
    if (raw !== undefined) drops.push('malformed');
    return [];
  }
  const out: SummaryLine[] = [];
  for (const line of raw) {
    const o = typeof line === 'object' && line !== null ? (line as Record<string, unknown>) : {};
    const textRaw = typeof o.text === 'string' ? o.text.replace(INLINE_REFS, ' ').replace(/\s+/g, ' ').trim() : '';
    if (!textRaw) {
      drops.push('malformed');
      continue;
    }
    const refIds = Array.isArray(o.refs) ? [...new Set(o.refs.filter((r): r is string => typeof r === 'string').map((r) => r.trim()))] : [];
    if (!refIds.length) {
      drops.push('no-refs');
      continue;
    }
    const refs = refIds.map((r) => input.refs.get(r));
    if (refs.some((r) => !r)) {
      drops.push('unknown-ref');
      continue;
    }
    if ((textRaw.match(ISSUE_KEY) ?? []).some((k) => !input.keys.has(k))) {
      drops.push('unknown-key');
      continue;
    }
    if (input.openTotals && [...textRaw.matchAll(OPEN_TOTAL)].some((m) => !input.openTotals!.has(numbersIn(m[1])[0]))) {
      drops.push('wrong-total');
      continue;
    }
    if (out.length < max) out.push({ text: clip(textRaw, MAX_LINE_CHARS).text, refs: refs as SummaryRef[] });
  }
  return out;
}

export function verifySummary(raw: unknown, input: SummaryInput): { overview: SummaryLine[]; risks: SummaryLine[]; dropped: LineDrop[] } {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const dropped: LineDrop[] = [];
  const overview = verifyLines(o.overview, input, 6, dropped);
  const risks = verifyLines(o.risks, input, 4, dropped);
  return { overview, risks, dropped };
}
