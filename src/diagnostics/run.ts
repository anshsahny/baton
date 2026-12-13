// Gathers Diagnostics inputs as the signed-in user, in parallel, within the resolver's 25 s limit.
// The interpretation lives in src/core/diagnostics.ts.

import { chat } from '@forge/llm';
import { confluenceCheck, graphCheck, indexingCheck, jiraAdminCheck, llmCheck, overall, rovoCheck, scopesCheck, type DiagnosticCheck, type QueryOutcome } from '../core/diagnostics';
import { contentText } from '../core/llm';
import { diagnoseResult } from '../core/scopeCheck';
import * as conf from '../confluence/rest';
import { runCuratedQuery } from '../graph/client';
import { ALL_QUERIES, PERSON_QUERIES, requiredScopes, userAri } from '../graph/queries';
import { DECLARED_GRAPH_SCOPES } from '../graph/scopes';
import { hasGlobalPermission } from '../jira/rest';
import { loadDemoState } from '../seed/demoWorkspace';
import type { DiagnosticsResult } from '../shared/defs';

export const PING_MODEL = 'claude-haiku-5-5';

/** These two return the demo items (the user reported every seeded work item and created every page), so they page further. */
const INDEXING_QUERIES = new Set(['userReportedWorkItems', 'userCreatedContent']);

async function pingLlm() {
  const started = Date.now();
  try {
    const res = await chat({ model: PING_MODEL, max_completion_tokens: 20, messages: [{ role: 'user', content: 'Reply with the single word OK.' }] });
    const reply = contentText(res.choices?.[0]?.message?.content).trim();
    return { ok: reply.length > 0, model: PING_MODEL, ms: Date.now() - started, reply, ...(reply ? {} : { error: 'Empty reply' }) };
  } catch (e) {
    return { ok: false, model: PING_MODEL, ms: Date.now() - started, error: String((e as Error)?.message ?? e).slice(0, 300) };
  }
}

async function checkConfluence(demoSpace?: { id: string; key: string }) {
  const access = await conf.checkConfluenceAccess();
  if (access.access !== 'ok') return { ...access };
  let space: { id: string; key: string; demo: boolean } | undefined = demoSpace ? { ...demoSpace, demo: true } : undefined;
  if (!space) {
    const first = await conf.listSpaces(1);
    const s = first.ok ? first.data.results[0] : undefined;
    if (s) space = { id: String(s.id), key: s.key, demo: false };
  }
  if (!space) return { ...access };
  const ops = await conf.spaceOperations(space.id);
  const canCreatePage = ops.ok && ops.data.operations.some((o) => o.operation === 'create' && o.targetType === 'page');
  return { ...access, space: { key: space.key, demo: space.demo, canCreatePage } };
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - started };
}

export async function runDiagnostics(accountId: string, displayName: string, environment: string): Promise<DiagnosticsResult> {
  const started = Date.now();
  const subjectId = userAri(accountId);
  const state = await loadDemoState();

  const [runs, llm, confluence, admin] = await Promise.all([
    timed(() => Promise.all(PERSON_QUERIES.map((q) => runCuratedQuery<{ __typename?: string; [k: string]: unknown }>(q, subjectId, { maxPages: INDEXING_QUERIES.has(q.id) ? 4 : 1, timeBudgetMs: 15000 })))),
    pingLlm(),
    timed(() => checkConfluence(state?.space)),
    timed(async () => {
      const r = await hasGlobalPermission('ADMINISTER');
      return r.ok ? { ok: true, admin: r.data } : { ok: false, error: `${r.status} ${r.error}` };
    }),
  ]);

  const outcomes: QueryOutcome[] = runs.value.map((run, i) => {
    const q = PERSON_QUERIES[i];
    const { diagnosis, missingScopes } = diagnoseResult({ ok: run.ok, count: run.nodes.length }, requiredScopes(q).scopes, DECLARED_GRAPH_SCOPES);
    return { label: q.label, ok: run.ok, count: run.nodes.length, hasMore: run.hasMore, diagnosis, missingScopes, unavailable: run.unavailable, ...(run.error ? { error: `${run.error.kind}: ${run.error.message}`.slice(0, 200) } : {}) };
  });

  // Every selection aliases the id field as <prefix>_id; collect those ARIs from the indexing queries.
  const aris: string[] = [];
  let indexingOk = true;
  runs.value.forEach((run, i) => {
    if (!INDEXING_QUERIES.has(PERSON_QUERIES[i].id)) return;
    if (!run.ok) indexingOk = false;
    for (const node of run.nodes) for (const [k, v] of Object.entries(node)) if (k.endsWith('_id') && typeof v === 'string') aris.push(v);
  });

  const graph = { ...graphCheck(outcomes), ms: runs.ms };
  const checks: DiagnosticCheck[] = [
    scopesCheck(ALL_QUERIES.flatMap((q) => requiredScopes(q).scopes), DECLARED_GRAPH_SCOPES),
    graph,
    indexingCheck(state, aris, indexingOk),
    llmCheck(llm),
    { ...confluenceCheck(confluence.value), ms: confluence.ms },
    { ...jiraAdminCheck(admin.value), ms: admin.ms },
    rovoCheck(environment),
  ];
  const result: DiagnosticsResult = { user: displayName, environment, checks, overall: overall(checks), ranAt: new Date().toISOString(), totalMs: Date.now() - started };
  console.log(JSON.stringify({ event: 'diagnostics', totalMs: result.totalMs, statuses: Object.fromEntries(checks.map((c) => [c.id, c.status])), indexing: checks[2].summary, llmMs: llm.ms }));
  return result;
}
