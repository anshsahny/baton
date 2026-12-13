// Resolver contract shared by the backend (makeResolver) and the Custom UI (typed invoke).
// Types only: no runtime imports, so both sides can import it.

import type { CheckStatus, DiagnosticCheck } from '../core/diagnostics';
import type { ItemChange, DecisionChange, Review } from '../core/review';
import type { Decision, GatherStepState, HandoffReason, HandoffStatus, HandoffSummary, Pack, PackAi, Person, SummaryLine } from '../core/handoff';
import type { ResultDiagnosis } from '../core/scopeCheck';
import type { SeedProgress, StepId } from '../core/seedPlan';
import type { ContextItem } from '../core/types';

export type { CheckStatus, DiagnosticCheck };
export type { ItemChange, DecisionChange, Review };
export type { Decision, GatherStepState, HandoffReason, HandoffStatus, HandoffSummary, Pack, PackAi, Person, SummaryLine };

export interface HandoffView {
  id: string;
  subject: Person;
  reason: HandoffReason;
  lastDay?: string;
  status: HandoffStatus;
  createdAt: string;
  updatedAt: string;
  steps: GatherStepState[];
  summary?: HandoffSummary;
  /** Why analysis failed (status `failed`). Not `error`, which marks a ResolverError. */
  failure?: string;
  /** Only from getHandoff, once the status is `ready`. */
  pack?: Pack;
  /** The reviewer's changes from Baton's defaults (see src/core/review.ts). */
  review?: Review;
}

export interface AppInfo {
  environmentType: string;
  /** Dev tools (Raw context, schema snapshot) are shown and allowed outside production only. */
  devTools: boolean;
  cloudId?: string;
}

export interface QueryStat {
  queryId: string;
  label: string;
  field: string;
  operationName: string;
  ok: boolean;
  diagnosis: ResultDiagnosis;
  /** Raw nodes returned (including types we don't normalise yet). */
  nodes: number;
  /** Nodes per `__typename`. */
  typeCounts: Record<string, number>;
  pages: number;
  hasMore: boolean;
  retries: number;
  ms: number;
  requestIds: string[];
  missingScopes: string[];
  error?: { kind: string; message: string };
}

export interface RawContextResult {
  subject: { accountId: string; displayName: string; isSelf: boolean };
  stats: QueryStat[];
  items: ContextItem[];
  /** Nodes not normalised yet, by graph type. */
  skipped: Record<string, number>;
  totalMs: number;
}

export type ResolverError = { error: string };

export interface DumpResult {
  ok: boolean;
  runId?: string;
  bytes: number;
  chunks: number;
  error?: string;
}

export interface DemoStepView {
  id: StepId;
  label: string;
  status: 'pending' | 'done' | 'skipped' | 'failed';
  detail?: string;
  ms?: number;
}

export interface DemoView {
  status: 'none' | 'creating' | 'complete';
  project?: { key: string };
  space?: { key: string };
  steps: DemoStepView[];
  progress: SeedProgress;
  /** Display names of the teammates some work was assigned to (empty = solo mode). */
  teammates: string[];
  startedAt?: string;
  finishedAt?: string;
  /** Sum of the steps' server time. */
  activeMs: number;
  /** Set when someone else created the workspace: only they can continue or remove it. */
  ownedByOther?: boolean;
}

export interface DemoStepResult {
  done: boolean;
  ran: ({ step: StepId } & Omit<DemoStepView, 'id' | 'label'>) | null;
  /** Another create or remove is running. */
  busy?: boolean;
  view: DemoView;
}

export interface DemoRemoveResult {
  ok: boolean;
  busy?: boolean;
  results: string[];
}

export interface DiagnosticsResult {
  user: string;
  environment: string;
  checks: DiagnosticCheck[];
  overall: { status: CheckStatus; counts: Record<CheckStatus, number> };
  ranAt: string;
  totalMs: number;
}

export type Defs = {
  getAppInfo: () => AppInfo;
  getDemoWorkspace: () => DemoView;
  /** Runs the next unfinished step of "Create demo workspace". Call until `done`. */
  seedDemoStep: (args: { includeTeammates?: boolean }) => DemoStepResult | ResolverError;
  removeDemoWorkspace: () => DemoRemoveResult | ResolverError;
  runDiagnostics: () => DiagnosticsResult | ResolverError;
  getRawContext: (args: { person?: string }) => RawContextResult | ResolverError;
  /** Active people matching a name or email, as the user sees them in Jira. */
  searchPeople: (args: { query: string }) => { people: Person[] } | ResolverError;
  startHandoff: (args: { accountId: string; reason: HandoffReason; lastDay?: string }) => HandoffView | ResolverError;
  /** Runs the next gather step as the user. Call until the status isn't `gathering`, then poll getHandoff. */
  handoffStep: (args: { id: string }) => HandoffView | ResolverError;
  getHandoff: (args: { id: string }) => HandoffView | ResolverError;
  listHandoffs: () => { handoffs: HandoffView[] } | ResolverError;
  /** The signed-in user (the wizard's default person). */
  getMe: () => Person | ResolverError;
  /** Saves include/successor changes on a ready pack; returns the whole review. */
  saveReview: (args: { id: string; items?: ItemChange[]; decisions?: DecisionChange[] }) => { review: Review } | ResolverError;
  /** Dev: logs the introspected schema in chunks (scripts/fixtures-from-logs.mjs reassembles it). */
  devSnapshotSchema: () => DumpResult;
  /** Dev: logs the raw first page (5 nodes) of every person query, for scrubbed test fixtures. */
  devRecordFixtures: (args: { person?: string }) => DumpResult;
};
