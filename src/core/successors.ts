// Successor scoring: who should take over an item, and why. Deterministic and explainable; every
// point comes from a signal with a human-readable reason. Pure: no Forge imports.

import type { CandidateProfile, Confidence, Suggestion } from './handoff';

/** Item-level signals tie a person to this item; person-level ones (team, collaboration) to the subject. */
export type SignalKind =
  | 'coEdited'
  | 'reviewer'
  | 'linkedWork'
  | 'waitingOnThis'
  | 'commented'
  | 'epicOwner'
  | 'epicChildren'
  | 'sameEpic'
  | 'attendee'
  | 'reported'
  | 'sameTeam'
  | 'collaborator';

export const SIGNAL_WEIGHTS: Readonly<Record<SignalKind, number>> = {
  coEdited: 4,
  reviewer: 4,
  linkedWork: 3,
  waitingOnThis: 3,
  commented: 3,
  epicOwner: 3,
  epicChildren: 2.5,
  sameEpic: 2,
  attendee: 2,
  reported: 1,
  sameTeam: 1.5,
  collaborator: 0.5,
};

const PERSON_LEVEL = new Set<SignalKind>(['sameTeam', 'collaborator']);

export interface Signal {
  accountId: string;
  name: string;
  kind: SignalKind;
  label: string;
  /** How many times it applies (3 comments, 2 sibling items). Defaults to 1. */
  count?: number;
}

export const LIGHT_MAX = 5;
export const HEAVY_MIN = 20;
/** At this many open items even a strong match drops one confidence level. */
export const OVERLOADED_MIN = 30;

/**
 * Light workloads help a little; heavy ones (20+ open) cost up to 4 points, and 30+ lowers confidence.
 * Unknown counts change nothing. Thresholds from the demo site (Phase 3): 15 open is normal for a
 * busy engineer, so it shouldn't outweigh three direct ties to an item.
 */
export function workloadAdjustment(openWork: number | null | undefined): { delta: number; reason?: string; heavy: boolean; overloaded: boolean } {
  if (openWork === null || openWork === undefined) return { delta: 0, heavy: false, overloaded: false };
  if (openWork <= LIGHT_MAX) return { delta: 0.5, reason: `Light workload: ${openWork} open`, heavy: false, overloaded: false };
  if (openWork >= HEAVY_MIN) return { delta: -Math.min(4, (openWork - HEAVY_MIN + 1) * 0.25), reason: `Heavy workload: ${openWork} open`, heavy: true, overloaded: openWork >= OVERLOADED_MIN };
  return { delta: 0, reason: `${openWork} open items`, heavy: false, overloaded: false };
}

/** Repeats add half weight each, up to three. Collaboration scales with the number of shared items. */
export function kindWeight(kind: SignalKind, count: number): number {
  const w = SIGNAL_WEIGHTS[kind];
  if (kind === 'collaborator') return w * Math.min(count, 6);
  return w * (1 + 0.5 * (Math.min(Math.max(count, 1), 3) - 1));
}

/** With `requireProfile`, only people who were looked up (active, a person, workload known) qualify. */
export function eligible(accountId: string, subjectId: string, profiles: Readonly<Record<string, CandidateProfile>>, requireProfile = false): boolean {
  if (accountId === subjectId) return false;
  const p = profiles[accountId];
  if (!p) return !requireProfile;
  return p.active && (p.accountType === undefined || p.accountType === 'atlassian');
}

const round = (n: number) => Math.round(n * 100) / 100;

export interface ScoreOptions {
  subjectId: string;
  profiles: Readonly<Record<string, CandidateProfile>>;
  /** Set once candidates were looked up, so unchecked people (e.g. other team members) aren't suggested. */
  requireProfile?: boolean;
  limit?: number;
}

/** Ranks people for one item. Nobody is suggested without at least one signal. */
export function scoreItem(signals: readonly Signal[], opts: ScoreOptions): Suggestion[] {
  const byPerson = new Map<string, { name: string; kinds: Map<SignalKind, { count: number; labels: string[] }> }>();
  for (const s of signals) {
    if (!eligible(s.accountId, opts.subjectId, opts.profiles, opts.requireProfile)) continue;
    const entry = byPerson.get(s.accountId) ?? { name: opts.profiles[s.accountId]?.name ?? s.name, kinds: new Map() };
    const k = entry.kinds.get(s.kind) ?? { count: 0, labels: [] };
    k.count += s.count ?? 1;
    if (!k.labels.includes(s.label)) k.labels.push(s.label);
    entry.kinds.set(s.kind, k);
    byPerson.set(s.accountId, entry);
  }

  const ranked = [...byPerson].map(([accountId, { name, kinds }]) => {
    let relation = 0;
    let social = 0;
    const weighted: Array<{ w: number; labels: string[] }> = [];
    for (const [kind, { count, labels }] of kinds) {
      const w = kindWeight(kind, count);
      if (PERSON_LEVEL.has(kind)) social += w;
      else relation += w;
      weighted.push({ w, labels });
    }
    const openWork = opts.profiles[accountId]?.openWork;
    const load = workloadAdjustment(openWork);
    const score = round(relation + social + load.delta);
    // Without a tie to this item (only team or general collaboration), a suggestion is a guess: low.
    let confidence: Confidence = relation >= 3 && score >= 3.5 ? 'high' : relation > 0 ? 'medium' : 'low';
    if (load.overloaded && confidence === 'high') confidence = 'medium';
    const reasons = weighted.sort((a, b) => b.w - a.w).flatMap((x) => x.labels);
    if (load.reason) reasons.push(load.reason);
    return { suggestion: { accountId, name, score, confidence, reasons } satisfies Suggestion, relation, openWork: openWork ?? Number.POSITIVE_INFINITY };
  });

  ranked.sort(
    (a, b) =>
      b.suggestion.score - a.suggestion.score ||
      b.relation - a.relation ||
      a.openWork - b.openWork ||
      a.suggestion.name.localeCompare(b.suggestion.name) ||
      a.suggestion.accountId.localeCompare(b.suggestion.accountId),
  );
  return ranked.slice(0, opts.limit ?? 3).map((r) => r.suggestion);
}
