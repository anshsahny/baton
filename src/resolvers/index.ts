// Custom UI resolvers. Every graph/REST call here runs as the signed-in user.

import { makeResolver, type Request } from '@forge/resolver';
import { runDiagnostics } from '../diagnostics/run';
import { isAccountId } from '../core/jiraParse';
import { isIsoDate, isReason } from '../core/handoff';
import { getHandoff, listHandoffs, NotFound, runNextStep as runNextHandoffStep, saveReview, startHandoff } from '../handoff/build';
import { handoffPanel, previewHandOver, retryHandOver, runHandOverStep, startHandOver } from '../handoff/execute';
import { bulkUsers, getMyself, searchUsers } from '../jira/rest';
import { getDemoWorkspace, removeDemoWorkspace, runNextStep } from '../seed/demoWorkspace';
import { getRadarHome, getShadowPlan, planShadow, runRadarStep, startScan } from '../radar/scan';
import type { Defs } from '../shared/defs';

type Ctx = Request['context'];

/**
 * Extra log lines with names and quotes in them, to check results against the demo site. Only where Forge says
 * this is the development environment: anything else, or nothing, means no.
 */
const logDetails = (context: Ctx) => context.environmentType === 'DEVELOPMENT';

export const handler = makeResolver<Defs>({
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
    return notFoundAsError(() => runNextHandoffStep(context.accountId, String(payload?.id ?? ''), logDetails(context)));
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
    return runRadarStep(context.accountId, logDetails(context));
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
    const issue = (context.extension as { issue?: { key?: string; id?: string | number } } | undefined)?.issue;
    if (!issue?.key) return { kind: 'none' as const };
    return handoffPanel(context.accountId, { key: issue.key, ...(issue.id ? { id: String(issue.id) } : {}) });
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
