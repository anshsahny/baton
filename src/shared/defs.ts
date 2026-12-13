// Resolver contract shared by the backend (makeResolver) and the Custom UI (typed invoke).
// Types only: no runtime imports, so both sides can import it.

import type { ResultDiagnosis } from '../core/scopeCheck';
import type { ContextItem } from '../core/types';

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

export type Defs = {
  getAppInfo: () => AppInfo;
  getRawContext: (args: { person?: string }) => RawContextResult | ResolverError;
  /** Dev: logs the introspected schema in chunks (scripts/fixtures-from-logs.mjs reassembles it). */
  devSnapshotSchema: () => DumpResult;
  /** Dev: logs the raw first page (5 nodes) of every person query, for scrubbed test fixtures. */
  devRecordFixtures: (args: { person?: string }) => DumpResult;
};
