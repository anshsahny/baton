// Handoff domain types: what gathering stores, and the pack analysis produces. Pure: no Forge imports.

import type { ContextItem, ContextItemType } from './types';

export type HandoffReason = 'leave' | 'team-change' | 'departure' | 'other';
/** After `ready`: `handing-over` while the reviewed changes run, `handed-over` once every step has run (some may have failed). */
export type HandoffStatus = 'gathering' | 'analysing' | 'ready' | 'failed' | 'handing-over' | 'handed-over';

/** Statuses that have a pack to show. */
export const hasPack = (s: HandoffStatus) => s === 'ready' || s === 'handing-over' || s === 'handed-over';
export type GatherStepId = 'graph' | 'jira' | 'knowledge' | 'people' | 'documents';

export const GATHER_STEPS: ReadonlyArray<{ id: GatherStepId; label: string }> = [
  { id: 'graph', label: 'Teamwork Graph: their work, pages, teams and goals' },
  { id: 'jira', label: 'Jira: open work, blockers, comments and epics' },
  { id: 'knowledge', label: 'Who else knows their pages and teams' },
  { id: 'people', label: 'Possible successors and their workload' },
  { id: 'documents', label: 'Their comments and pages, for decisions' },
];

export interface Person {
  accountId: string;
  name: string;
  /** An app's account (Jira says so): it can report or comment, but never takes work over. */
  app?: true;
}

/** Where a piece of data came from; shown so people can tell graph data from direct reads. */
export type Origin = 'graph' | 'jira' | 'confluence';

export interface SourceStat {
  id: string;
  label: string;
  origin: Origin;
  ok: boolean;
  count: number;
  /** Items the graph links to but couldn't load (deleted or hidden). */
  unavailable?: number;
  ms?: number;
  error?: string;
  /** This source stood in for a failed or still-indexing graph source. */
  fallback?: boolean;
  /** Baton stopped at its own limit: the source has more. */
  more?: boolean;
  /** It failed because the product was rate limiting. */
  busy?: boolean;
}

export type StatusCategory = 'new' | 'indeterminate' | 'done';

export interface JiraLink {
  type: string;
  /** From the subject's item: it blocks `key`, or is blocked by `key`. */
  direction: 'blocks' | 'blockedBy' | 'relates';
  key: string;
  summary?: string;
  statusName?: string;
  statusCategory?: StatusCategory;
  assignee?: Person;
}

/** One Jira work item read over REST, as the user. */
export interface JiraWork {
  id: string;
  key: string;
  summary: string;
  url?: string;
  issueType?: string;
  isEpic: boolean;
  statusName: string;
  statusCategory: StatusCategory;
  priority?: string;
  dueDate?: string;
  updated?: string;
  assignee?: Person;
  reporter?: Person;
  parent?: { key: string; summary?: string };
  links: JiraLink[];
  /** Comment authors other than nobody, with how many comments each wrote. */
  commenters: Array<Person & { count: number }>;
}

/** Another work item in the same epic (or a child of the subject's epic). */
export interface EpicPeer {
  key: string;
  summary?: string;
  parentKey: string;
  assignee?: Person;
  statusCategory: StatusCategory;
}

export interface TeamInfo {
  id: string;
  name: string;
  members: Person[];
  /** Members weren't fetched (too many teams, or the query failed). */
  membersUnknown?: boolean;
}

export interface CandidateProfile {
  accountId: string;
  name: string;
  active: boolean;
  /** 'atlassian' for people; apps and customers are never suggested. */
  accountType?: string;
  /** Open work items assigned to them, or null if the count failed. */
  openWork: number | null;
}

/** Everything gathered as the viewer, stored per handoff (only its creator can read it). */
export interface GatheredContext {
  version: 1;
  subject: Person;
  viewer: string;
  /** Normalised graph items, merged across queries. */
  items: ContextItem[];
  /** Subject's open Jira work, plus the epics and linked items around it, by key. */
  jira: Record<string, JiraWork>;
  /** The subject's open-work JQL ran; when true, `jira` is authoritative for "open". */
  jiraOpenWorkKnown: boolean;
  /** Jira's estimate of all their open work, when there's more than Baton reads. */
  jiraOpenWorkTotal?: number;
  /** Epic key → its open children (all assignees). */
  epicPeers: Record<string, EpicPeer[]>;
  /** Epic key → its assignee. */
  epicOwners: Record<string, Person | undefined>;
  /** Graph item id → contributors (from the graph, or page versions as a fallback). */
  pageContributors: Record<string, Person[]>;
  teams: TeamInfo[];
  candidates: Record<string, CandidateProfile>;
  sources: SourceStat[];
  /** Text of their Jira comments and pages, for decision extraction (Phase 4). Absent in older contexts. */
  documents?: SourceDoc[];
}

/** One piece of text the person wrote, read as the viewer. The LLM sees exactly `text`, and quotes are checked against it. */
export interface SourceDoc {
  /** `comment:<Jira comment id>` or `page:<Confluence page id>`. */
  id: string;
  kind: 'comment' | 'page';
  /** Page title, or the work item's summary for a comment. */
  title: string;
  /** Work item key, for comments. */
  key?: string;
  url?: string;
  /** The pack item this belongs to (page items), when known. */
  itemId?: string;
  authorId?: string;
  ownerId?: string;
  createdAt?: string;
  text: string;
  truncated?: boolean;
}

/** A decision whose quote was found word for word in something the person wrote. */
export interface Decision {
  id: string;
  /** The model's one-line paraphrase; the quote is the evidence. */
  decision: string;
  rationale?: string;
  /** The source's own words (whitespace normalised), never the model's copy. */
  quote: string;
  sourceId: string;
  sourceKind: SourceDoc['kind'];
  sourceTitle: string;
  key?: string;
  url?: string;
  itemId?: string;
  createdAt?: string;
}

export interface SummaryRef {
  kind: 'item' | 'risk' | 'decision';
  id: string;
  label: string;
}

export interface SummaryLine {
  text: string;
  refs: SummaryRef[];
}

export type AiPartStatus = 'pending' | 'ok' | 'failed' | 'skipped';

export interface AiCallStat {
  task: 'decisions' | 'summary';
  model: string;
  ms: number;
  ok: boolean;
  inputTokens?: number;
  outputTokens?: number;
  usd?: number;
  /** Why the model stopped (`tool_use`, `max_tokens`…). */
  finish?: string;
  error?: string;
}

/** The LLM part of a pack. Everything in it passed verification; the rest of the pack never depends on it. */
export interface PackAi {
  status: 'pending' | 'ready' | 'partial' | 'unavailable';
  startedAt: string;
  finishedAt?: string;
  decisionsStatus: AiPartStatus;
  decisions: Decision[];
  /** Documents read for decisions, and proposals the verifier dropped. */
  documents: number;
  rejected: number;
  summaryStatus: AiPartStatus;
  summary?: { overview: SummaryLine[]; risks: SummaryLine[] };
  /** Why something is missing, in plain words. */
  note?: string;
  calls: AiCallStat[];
  inputTokens: number;
  outputTokens: number;
  usd?: number;
}

export type SectionId = 'openWork' | 'inFlightCode' | 'knowledge' | 'commitments';

export const SECTIONS: ReadonlyArray<{ id: SectionId; label: string }> = [
  { id: 'openWork', label: 'Open work' },
  { id: 'inFlightCode', label: 'In-flight code' },
  { id: 'knowledge', label: 'Knowledge owned' },
  { id: 'commitments', label: 'Commitments' },
];

export type Confidence = 'high' | 'medium' | 'low';

export interface Suggestion {
  accountId: string;
  name: string;
  score: number;
  confidence: Confidence;
  reasons: string[];
}

export interface PackItem {
  id: string;
  type: ContextItemType;
  /** Display type: "Story", "Epic", "Page", "Goal". */
  typeLabel: string;
  title: string;
  key?: string;
  url?: string;
  status?: string;
  dueAt?: string;
  priority?: string;
  /** Why this is the subject's: "Assigned to Ansh". */
  why: string;
  origin: Origin | 'both';
  /** Where the item came from when the graph didn't have it yet. */
  originNote?: string;
  /** Teams are context only; everything else needs a new owner. */
  needsSuccessor: boolean;
  successors: Suggestion[];
}

export type RiskKind = 'blocking-others' | 'blocked' | 'overdue' | 'due-soon' | 'due-after-leaving' | 'no-reviewer' | 'single-reviewer' | 'single-owner' | 'meeting-lead';
export type Severity = 'high' | 'medium' | 'low';

export interface Risk {
  id: string;
  kind: RiskKind;
  severity: Severity;
  title: string;
  detail: string;
  itemIds: string[];
}

export interface Pack {
  version: 1;
  subject: Person;
  builtAt: string;
  lastDay?: string;
  sections: Record<SectionId, PackItem[]>;
  risks: Risk[];
  /** No possible successor was found anywhere (solo site, or nobody connected). */
  solo: boolean;
  soloHint?: string;
  /** Sections that may be incomplete, with the sources that failed for each. Never claim "none" for these. */
  gaps: Partial<Record<SectionId, string[]>>;
  /** A gap came from rate limiting, so trying again in a minute is likely to help. */
  busy?: boolean;
  /** Sections where nothing failed but Baton stopped at its own limit: one sentence each. */
  limits?: Partial<Record<SectionId, string>>;
  sources: SourceStat[];
  /** Absent in packs built before Phase 4. */
  ai?: PackAi;
}

/** `ari:cloud:identity::user/<accountId>` → `<accountId>`; plain account ids pass through. */
export function accountIdOf(id: string | undefined | null): string | undefined {
  if (!id) return undefined;
  const m = /^ari:cloud:identity::user\/(.+)$/.exec(id);
  return m ? m[1] : id.startsWith('ari:') ? undefined : id;
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** Graph status text when there's no Jira status category. */
export function looksDone(status: string | undefined, resolvedAt?: string): boolean {
  if (resolvedAt) return true;
  return /^(done|closed|resolved|complete(d)?|merged|declined|cancell?ed|archived)$/i.test(status ?? '');
}

// ---- Handoff records (stored in the `handoff` custom entity) ----

export type StepStatus = 'pending' | 'done' | 'failed';

export interface GatherStepState {
  id: GatherStepId;
  status: StepStatus;
  summary?: string;
  ms?: number;
  error?: string;
}

export interface HandoffSummary {
  openWork: number;
  inFlightCode: number;
  knowledge: number;
  commitments: number;
  risks: number;
  highRisks: number;
  /** Items that need a new owner, and how many of them have a suggestion. */
  needSuccessor: number;
  withSuccessor: number;
  /** Open work only Jira knew about (the graph hasn't indexed it yet). */
  fromJiraOnly: number;
  /** Sections a failed source may have left incomplete. */
  incompleteSections: number;
  solo: boolean;
  /** Audit of the LLM part: what it found and what it cost. */
  ai?: { status: PackAi['status']; decisions: number; rejected: number; inputTokens: number; outputTokens: number; usd?: number };
  /** The run of the reviewed handoff (Phase 6). */
  execution?: { state: 'running' | 'done' | 'partial'; reassigned: number; commented: number; failed: number; trackerKey?: string; finishedAt?: string };
}

/** Attribute names match the manifest's `handoff` entity. Empty strings can't be stored: omit them. */
export interface HandoffRecord {
  createdBy: string;
  subjectId: string;
  subjectName: string;
  reason: HandoffReason;
  lastDay?: string;
  status: HandoffStatus;
  createdAt: string;
  updatedAt: string;
  steps: GatherStepState[];
  summary?: HandoffSummary;
  error?: string;
  jobId?: string;
}

export const REASONS: ReadonlyArray<{ id: HandoffReason; label: string }> = [
  { id: 'leave', label: 'Going on leave' },
  { id: 'team-change', label: 'Changing teams' },
  { id: 'departure', label: 'Leaving the company' },
  { id: 'other', label: 'Other' },
];

export const isReason = (r: unknown): r is HandoffReason => REASONS.some((x) => x.id === r);
export const isIsoDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

export function newSteps(): GatherStepState[] {
  return GATHER_STEPS.map((s) => ({ id: s.id, status: 'pending' }));
}

export function nextGatherStep(steps: readonly GatherStepState[]): GatherStepId | null {
  return steps.find((s) => s.status === 'pending')?.id ?? null;
}

export function packSummary(pack: Pack): HandoffSummary {
  const all = Object.values(pack.sections).flat();
  const need = all.filter((i) => i.needsSuccessor);
  return {
    openWork: pack.sections.openWork.length,
    inFlightCode: pack.sections.inFlightCode.length,
    knowledge: pack.sections.knowledge.length,
    commitments: pack.sections.commitments.length,
    risks: pack.risks.length,
    highRisks: pack.risks.filter((r) => r.severity === 'high').length,
    needSuccessor: need.length,
    withSuccessor: need.filter((i) => i.successors.length > 0).length,
    fromJiraOnly: pack.sections.openWork.filter((i) => i.origin === 'jira').length,
    incompleteSections: Object.keys(pack.gaps).length,
    solo: pack.solo,
    ...(pack.ai
      ? { ai: { status: pack.ai.status, decisions: pack.ai.decisions.length, rejected: pack.ai.rejected, inputTokens: pack.ai.inputTokens, outputTokens: pack.ai.outputTokens, ...(pack.ai.usd !== undefined ? { usd: pack.ai.usd } : {}) } }
      : {}),
  };
}

/** Packs stored by earlier builds lack fields added since; fill them so readers never crash (Phase 3: `gaps`). */
export function upgradePack(pack: Pack, now = new Date()): Pack {
  const up = { ...pack, gaps: pack.gaps ?? {} };
  // The consumer died mid-way (timeout): say so instead of spinning forever.
  if (up.ai?.status === 'pending' && now.getTime() - Date.parse(up.ai.startedAt) > AI_STALE_MS) {
    up.ai = { ...up.ai, status: 'unavailable', decisionsStatus: up.ai.decisionsStatus === 'pending' ? 'failed' : up.ai.decisionsStatus, summaryStatus: up.ai.summaryStatus === 'pending' ? 'failed' : up.ai.summaryStatus, note: "The AI step didn't finish. Rebuild the pack to try again." };
  }
  return up;
}

/** Longer than the consumer's 300 s timeout. */
export const AI_STALE_MS = 6 * 60 * 1000;

/** Analysis that never finished (the background job died): shown as failed, so nobody waits on it forever. */
export const analysisStuck = (rec: Pick<HandoffRecord, 'status' | 'updatedAt'>, now = new Date()): boolean => rec.status === 'analysing' && now.getTime() - Date.parse(rec.updatedAt) > AI_STALE_MS;

export function pendingAi(now: Date): PackAi {
  return { status: 'pending', startedAt: now.toISOString(), decisionsStatus: 'pending', decisions: [], documents: 0, rejected: 0, summaryStatus: 'pending', calls: [], inputTokens: 0, outputTokens: 0 };
}

/** Splits text into pieces of at most `size` characters (KVS values are capped at 240 KiB). */
export function splitChunks(text: string, size: number): string[] {
  if (size < 1) throw new Error('chunk size must be positive');
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}
