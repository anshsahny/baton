// Custom UI resolvers. Every graph/REST call here runs as the signed-in user.

import { makeResolver, type Request } from '@forge/resolver';
import { gzipSync } from 'node:zlib';
import { normaliseAll, type RawNode } from '../core/normalise';
import { diagnoseResult } from '../core/scopeCheck';
import { requestGraph, runCuratedQuery } from '../graph/client';
import { SCHEMA_SNAPSHOT_QUERY } from '../graph/introspection';
import { buildQueryText, PERSON_QUERIES, queryVariables, requiredScopes, userAri } from '../graph/queries';
import { DECLARED_GRAPH_SCOPES } from '../graph/scopes';
import { runDiagnostics } from '../diagnostics/run';
import { isAccountId } from '../core/jiraParse';
import { isIsoDate, isReason } from '../core/handoff';
import { getHandoff, listHandoffs, NotFound, runNextStep as runNextHandoffStep, saveReview, startHandoff } from '../handoff/build';
import { handoffPanel, previewHandOver, replayHandOver, retryHandOver, runHandOverStep, startHandOver } from '../handoff/execute';
import { bulkUsers, getMyself, searchUsers } from '../jira/rest';
import { getDemoWorkspace, removeDemoWorkspace, runNextStep } from '../seed/demoWorkspace';
import { getRadarHome, getShadowPlan, planShadow, runRadarStep, startScan } from '../radar/scan';
import type { Defs, QueryStat, RawContextResult } from '../shared/defs';

type Ctx = Request['context'];

const devToolsAllowed = (context: Ctx) => context.environmentType !== 'PRODUCTION';

/** Resolve "who": empty → the signed-in user; otherwise a Jira user search (as the user). */
async function resolveSubject(context: Ctx, person?: string): Promise<RawContextResult['subject'] | { error: string }> {
  const self: string | undefined = context.accountId;
  if (!self) return { error: 'No signed-in user in this context.' };
  const query = person?.trim();
  if (!query) {
    const me = await getMyself();
    return { accountId: self, displayName: me.ok ? me.data.displayName : 'You', isSelf: true };
  }
  const found = await searchUsers(query, 5);
  if (!found.ok) return { error: `User search failed (${found.status}): ${found.error}` };
  const user = found.data[0];
  if (!user) return { error: `No active user matches "${query}".` };
  return { accountId: user.accountId, displayName: user.displayName, isSelf: user.accountId === self };
}

export const handler = makeResolver<Defs>({
  getAppInfo({ context }) {
    return { environmentType: String(context.environmentType ?? 'UNKNOWN'), devTools: devToolsAllowed(context), cloudId: context.cloudId };
  },

  getDemoWorkspace({ context }) {
    return getDemoWorkspace(String(context.accountId ?? ''));
  },

  async seedDemoStep({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return runNextStep(context.accountId, payload?.includeTeammates !== false);
  },

  async removeDemoWorkspace({ context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return removeDemoWorkspace(context.accountId);
  },

  async runDiagnostics({ context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    const me = await getMyself();
    return runDiagnostics(context.accountId, me.ok ? me.data.displayName : 'You', String(context.environmentType ?? 'UNKNOWN'));
  },

  async searchPeople({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    const query = String(payload?.query ?? '').trim();
    if (query.length < 2) return { people: [] };
    const found = await searchUsers(query, 8);
    if (!found.ok) return { error: `User search failed (${found.status}): ${found.error}` };
    return { people: found.data.map((u) => ({ accountId: u.accountId, name: u.displayName })) };
  },

  async startHandoff({ payload, context }) {
    const viewer: string | undefined = context.accountId;
    if (!viewer) return { error: 'No signed-in user in this context.' };
    const { accountId, reason, lastDay } = payload ?? ({} as never);
    if (typeof accountId !== 'string' || !isAccountId(accountId)) return { error: 'Choose a person.' };
    if (!isReason(reason)) return { error: 'Choose a reason.' };
    if (lastDay !== undefined && lastDay !== '' && !isIsoDate(lastDay)) return { error: 'The last day must be a date.' };
    // Look the person up as the viewer: they must be someone the viewer can see in Jira.
    const users = await bulkUsers([accountId]);
    const user = users.ok ? users.data.values.find((u) => u.accountId === accountId) : undefined;
    if (!user) return { error: users.ok ? "That person isn't visible to you in Jira." : `User lookup failed (${users.status}): ${users.error}` };
    if (user.accountType !== 'atlassian') return { error: 'Handoffs are for people, not apps.' };
    return startHandoff(viewer, { accountId, name: user.displayName }, reason, lastDay || undefined);
  },

  async handoffStep({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return notFoundAsError(() => runNextHandoffStep(context.accountId, String(payload?.id ?? ''), devToolsAllowed(context)));
  },

  async getHandoff({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return notFoundAsError(() => getHandoff(context.accountId, String(payload?.id ?? '')));
  },

  async listHandoffs({ context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return { handoffs: await listHandoffs(context.accountId) };
  },

  async getMe({ context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    const me = await getMyself();
    return me.ok ? { accountId: me.data.accountId, name: me.data.displayName } : { error: `Couldn't look you up in Jira (${me.status}).` };
  },

  async saveReview({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return notFoundAsError(() => saveReview(context.accountId, String(payload?.id ?? ''), { items: payload?.items, decisions: payload?.decisions }));
  },

  // ---- Running a handoff (Phase 6): writes as the user, only after confirmation in the UI ----

  async previewHandOver({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return notFoundAsError(() => previewHandOver(context.accountId, String(payload?.id ?? '')));
  },

  async startHandOver({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    const spaceId = payload?.spaceId === null ? null : typeof payload?.spaceId === 'string' ? payload.spaceId : undefined;
    return notFoundAsError(() => startHandOver(context.accountId, String(payload?.id ?? ''), { projectId: payload?.projectId, spaceId }));
  },

  async handOverStep({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return notFoundAsError(() => runHandOverStep(context.accountId, String(payload?.id ?? '')));
  },

  async retryHandOver({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return notFoundAsError(() => retryHandOver(context.accountId, String(payload?.id ?? '')));
  },

  async replayHandOver({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    if (!devToolsAllowed(context)) return { error: 'Development tool.' };
    return notFoundAsError(() => replayHandOver(context.accountId, String(payload?.id ?? '')));
  },

  // ---- Bus-factor radar (Phase 7): reads as the user; "Plan a shadow" writes only after confirmation ----

  async getRadar({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return getRadarHome(context.accountId, typeof payload?.projectId === 'string' ? payload.projectId : undefined);
  },

  async startRadarScan({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return startScan(context.accountId, context.cloudId, { projectId: payload?.projectId, spaceId: payload?.spaceId });
  },

  async radarStep({ context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return runRadarStep(context.accountId, devToolsAllowed(context));
  },

  async getShadowPlan({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return getShadowPlan(context.accountId, { projectId: payload?.projectId, flagId: payload?.flagId });
  },

  async planShadow({ payload, context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    return planShadow(context.accountId, { projectId: payload?.projectId, flagId: payload?.flagId, accountId: payload?.accountId });
  },

  async getHandoffPanel({ context }) {
    if (!context.accountId) return { error: 'No signed-in user in this context.' };
    // The issue comes from the platform's context for this panel, never from the page.
    const issueKey = (context.extension as { issue?: { key?: string } } | undefined)?.issue?.key;
    if (!issueKey) return { kind: 'none' as const };
    return handoffPanel(context.accountId, issueKey);
  },

  async getRawContext({ payload, context }) {
    if (!devToolsAllowed(context)) return { error: 'Raw context is a development tool.' };
    const started = Date.now();
    const subject = await resolveSubject(context, payload?.person);
    if ('error' in subject) return subject;

    const subjectId = userAri(subject.accountId);
    // Queries run in parallel; each pages up to 100 nodes within the resolver's 25 s budget.
    const runs = await Promise.all(PERSON_QUERIES.map((q) => runCuratedQuery<RawNode>(q, subjectId, { maxPages: 4, timeBudgetMs: 15000 })));

    const stats: QueryStat[] = runs.map((run, i) => {
      const q = PERSON_QUERIES[i];
      const typeCounts: Record<string, number> = {};
      for (const n of run.nodes) typeCounts[n.__typename ?? 'unknown'] = (typeCounts[n.__typename ?? 'unknown'] ?? 0) + 1;
      const { diagnosis, missingScopes } = diagnoseResult({ ok: run.ok, count: run.nodes.length }, requiredScopes(q).scopes, DECLARED_GRAPH_SCOPES);
      return {
        queryId: q.id,
        label: q.label,
        field: q.field,
        operationName: run.operationName,
        ok: run.ok,
        diagnosis,
        nodes: run.nodes.length,
        typeCounts,
        pages: run.pages,
        hasMore: run.hasMore,
        retries: run.retries,
        ms: run.ms,
        requestIds: run.requestIds,
        missingScopes,
        ...(run.error ? { error: { kind: run.error.kind, message: run.error.message } } : {}),
      };
    });
    const { items, skipped } = normaliseAll(runs.map((run, i) => ({ queryId: PERSON_QUERIES[i].id, relationship: PERSON_QUERIES[i].relationship, nodes: run.nodes })));
    return { subject, stats, items, skipped, totalMs: Date.now() - started };
  },

  async devSnapshotSchema({ context }) {
    if (!devToolsAllowed(context)) return { ok: false, bytes: 0, chunks: 0, error: 'Development tool.' };
    const res = await requestGraph(SCHEMA_SNAPSHOT_QUERY);
    const body = res.body as { data?: unknown; errors?: unknown[] };
    if (res.status !== 200 || !body?.data || (body.errors && body.errors.length)) {
      return { ok: false, bytes: 0, chunks: 0, error: `${res.requestId ?? ''} ${JSON.stringify(body?.errors ?? body).slice(0, 500)}` };
    }
    const runId = new Date().toISOString();
    return { ok: true, runId, ...logDump('schema', runId, JSON.stringify(body.data)) };
  },

  async devRecordFixtures({ payload, context }) {
    if (!devToolsAllowed(context)) return { ok: false, bytes: 0, chunks: 0, error: 'Development tool.' };
    const subject = await resolveSubject(context, payload?.person);
    if ('error' in subject) return { ok: false, bytes: 0, chunks: 0, error: subject.error };
    const runId = new Date().toISOString();
    const subjectId = userAri(subject.accountId);
    const pages = await Promise.all(
      PERSON_QUERIES.map(async (q) => ({
        queryId: q.id,
        field: q.field,
        response: await requestGraph(buildQueryText(q), { ...queryVariables(q, subjectId), first: 5, after: null }),
      })),
    );
    return { ok: true, runId, ...logDump('fixtures', runId, JSON.stringify(pages)) };
  },
});

async function notFoundAsError<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof NotFound) return { error: e.message };
    throw e;
  }
}

/**
 * Logs text gzipped + base64 as `BATONDUMP <kind>.gz <runId> i/n <chunk>` lines. Forge drops log
 * output past roughly 156 KB per invocation (Phase 1: a 266 KB dump stopped at chunk 26 of 45).
 */
function logDump(kind: string, runId: string, text: string): { bytes: number; chunks: number } {
  const packed = gzipSync(Buffer.from(text, 'utf8')).toString('base64');
  const CHUNK = 6000;
  const n = Math.max(1, Math.ceil(packed.length / CHUNK));
  for (let i = 0; i < n; i++) console.log(`BATONDUMP ${kind}.gz ${runId} ${i + 1}/${n} ${packed.slice(i * CHUNK, (i + 1) * CHUNK)}`);
  return { bytes: text.length, chunks: n };
}
