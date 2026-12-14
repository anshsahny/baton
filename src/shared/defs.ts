// Resolver contract shared by the backend (makeResolver) and the Custom UI (typed invoke).
// Types only: no runtime imports, so both sides can import it.

import type { CheckStatus, DiagnosticCheck } from '../core/diagnostics';
import type { ItemChange, DecisionChange, Review } from '../core/review';
import type { Decision, GatherStepState, HandoffReason, HandoffStatus, HandoffSummary, Pack, PackAi, Person, SummaryLine } from '../core/handoff';
import type { AuditEntry, Execution, ExecutionCounts, ExecutionState, ItemAction, ItemTask } from '../core/execute';
import type { SectionId } from '../core/handoff';
import type { ConfluenceAccess } from '../core/rest';
import type { ResultDiagnosis } from '../core/scopeCheck';
import type { SeedProgress, StepId } from '../core/seedPlan';
import type { ContextItem } from '../core/types';
import type { Exposure, FlagKind, Level, Radar, RadarFlag, RadarPersonRow, RadarStepId, ShadowCandidate } from '../core/busfactor';

export type { CheckStatus, DiagnosticCheck };
export type { ItemChange, DecisionChange, Review };
export type { AuditEntry, Execution, ExecutionCounts, ExecutionState, ItemAction, ItemTask };
export type { Decision, GatherStepState, HandoffReason, HandoffStatus, HandoffSummary, Pack, PackAi, Person, SummaryLine };
export type { Exposure, FlagKind, Level, Radar, RadarFlag, RadarPersonRow, RadarStepId, ShadowCandidate };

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
  /** The run of the reviewed handoff, once started (Phase 6). */
  execution?: ExecutionView;
}

export interface ExecutionView extends Execution {
  state: ExecutionState;
  counts: ExecutionCounts;
  audit: AuditEntry[];
}

export interface PreviewItem {
  itemId: string;
  section: SectionId;
  typeLabel: string;
  title: string;
  key?: string;
  url?: string;
  successor: Person | null;
  /** Who owns the work item now (Jira work items only). */
  current?: Person | null;
  action: ItemAction;
  note?: string;
}

export interface Place {
  id: string;
  key: string;
  name: string;
}

/** Exactly what "Hand over" will change, read from Jira as it is now. */
export interface HandOverPreview {
  by: Person;
  subject: Person;
  items: PreviewItem[];
  /** `people`: how many people the reassigned work items go to. */
  counts: { reassign: number; already: number; changed: number; unowned: number; list: number; people: number };
  projects: Place[];
  defaultProjectId?: string;
  confluence: { access: ConfluenceAccess; message?: string; spaces: Place[]; defaultSpaceId?: string };
  trackerSummary: string;
  pageTitle: string;
  decisions: number;
  risks: number;
  /** One comment exactly as it will be posted (as text). */
  comment?: { key: string; text: string };
  /** Why it can't run yet. */
  blockers: string[];
}

/** A bus-factor scan while it runs (Phase 7). */
export interface RadarScanView {
  id: string;
  startedAt: string;
  project: Place;
  space: Place | null;
  steps: Array<{ id: RadarStepId; label: string; status: 'pending' | 'done' | 'failed' | 'skipped'; summary?: string; error?: string; ms?: number }>;
  done: boolean;
}

/** The radar tab: where it can look, the last result for the chosen project, and any scan in progress. */
export interface RadarHome {
  places: {
    projects: Place[];
    confluence: { access: ConfluenceAccess; message?: string; spaces: Place[] };
    defaultProjectId?: string;
    /** null: no space (chosen last time, or none to offer). */
    defaultSpaceId: string | null;
  };
  radar: Radar | null;
  scan: RadarScanView | null;
}

/** What "Plan a shadow" will create. */
export interface ShadowPlan {
  flag: RadarFlag;
  project: Place;
  by: Person;
  issueType?: string;
  summary: string;
  blockers: string[];
}

export interface ShadowResult {
  key: string;
  url?: string;
  assignee?: Person;
  /** It was already planned: nothing new was created. */
  existing: boolean;
  notes: string[];
  radar: Radar;
}

/** The Baton panel on a Handoff work item. */
export type HandoffPanel =
  | { kind: 'none' }
  | { kind: 'missing' }
  | { kind: 'error'; message: string }
  | {
      kind: 'handoff';
      /** The viewer ran this handoff: they can open it in Baton. */
      own: boolean;
      id: string;
      subject: Person;
      by: Person;
      reason: HandoffReason;
      lastDay?: string;
      status: HandoffStatus;
      state: ExecutionState;
      counts: ExecutionCounts;
      page?: { title: string; url: string };
      finishedAt?: string;
      /** Only for the person who ran it. */
      failed: Array<{ key?: string; title: string; error: string }>;
      /** Items handed to the viewer. */
      yours: Array<{ key?: string; title: string; typeLabel: string; url?: string }>;
    };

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
  /** What "Hand over" would change, checked against Jira now. Changes nothing. */
  previewHandOver: (args: { id: string }) => HandOverPreview | ResolverError;
  /** Confirms the handoff: saves the plan and starts the run. `spaceId: null` = no handover page. */
  startHandOver: (args: { id: string; projectId: string; spaceId: string | null }) => HandoffView | ResolverError;
  /** Runs the next part of a started handoff as the user. Call until the status isn't `handing-over`. */
  handOverStep: (args: { id: string }) => (HandoffView & { busy?: boolean }) | ResolverError;
  /** Runs the failed steps again. */
  retryHandOver: (args: { id: string }) => HandoffView | ResolverError;
  /** Development only: runs every step again from scratch, to check nothing is made twice. */
  replayHandOver: (args: { id: string }) => HandoffView | ResolverError;
  /** The radar tab. `projectId` picks which project's last result to show. */
  getRadar: (args: { projectId?: string }) => RadarHome | ResolverError;
  /** Starts a scan as the user. `spaceId: null` = Jira only. Then call radarStep until `done`. */
  startRadarScan: (args: { projectId: string; spaceId: string | null }) => RadarScanView | ResolverError;
  radarStep: () => { scan: RadarScanView; radar?: Radar; busy?: boolean } | ResolverError;
  /** What "Plan a shadow" will create for one flag. Changes nothing. */
  getShadowPlan: (args: { projectId: string; flagId: string }) => ShadowPlan | ResolverError;
  /** Creates the shadow task as the user, after they confirm in the dialog. */
  planShadow: (args: { projectId: string; flagId: string; accountId: string }) => ShadowResult | ResolverError;
  /** The issue panel: the handoff this work item tracks, if any. */
  getHandoffPanel: () => HandoffPanel | ResolverError;
  /** Dev: logs the introspected schema in chunks (scripts/fixtures-from-logs.mjs reassembles it). */
  devSnapshotSchema: () => DumpResult;
  /** Dev: logs the raw first page (5 nodes) of every person query, for scrubbed test fixtures. */
  devRecordFixtures: (args: { person?: string }) => DumpResult;
};
