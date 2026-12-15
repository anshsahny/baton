// Rovo actions: all GET and read-only, shared by the Baton agent, the handoff-planner skill and the
// "Baton Context" MCP server. Each runs as the person calling it, answers in under 15 s with compact JSON
// plus markdown, and links back to Baton for anything that changes Jira or Confluence.

import type { Radar } from '../core/busfactor';
import {
  decisionsAnswer,
  handoffPackAnswer,
  matchProject,
  md,
  noDecisionsYet,
  personContextAnswer,
  radarAnswer,
  successorsAnswer,
  workItemKey,
  type ActionResult,
} from '../core/rovo';
import { getCachedRadar, getRadarHome, runRadarStep, startScan } from '../radar/scan';
import { ActionFailure, batonLink, callOf, isResult, livePack, packFor, resolvePerson, savedHandoff, savedPack, site, type ActionCall } from './sources';

type Payload = Record<string, unknown> & { context?: Record<string, unknown> };
interface FnContext {
  principal?: { accountId?: string };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function failed(message: string): ActionResult {
  return { status: 'error', message, markdown: `Baton couldn't answer: ${md(message)}` };
}

/** Logs every call (no names or ids of people), and turns a throw into an error answer. */
const action =
  (name: string, fn: (payload: Payload, call: ActionCall) => Promise<ActionResult>) =>
  async (payload: Payload | undefined, context: FnContext | undefined): Promise<ActionResult> => {
    const call = callOf(payload as never, context);
    if (isResult(call)) return call;
    let result: ActionResult;
    try {
      result = await fn(payload ?? {}, call);
    } catch (e) {
      const message = e instanceof ActionFailure ? e.message : String((e as Error)?.message ?? e).slice(0, 200);
      console.log(JSON.stringify({ event: 'action.error', action: name, surface: call.surface, error: message }));
      result = failed(message);
    }
    const src = result.source;
    console.log(
      JSON.stringify({
        event: 'action.run',
        action: name,
        surface: call.surface,
        status: result.status,
        ms: Date.now() - call.started,
        ...(src ? { source: src.kind === 'live' ? (src.cached ? 'live-cached' : 'live') : src.kind === 'radar' ? (src.fresh ? 'radar-scanned' : 'radar-cached') : 'handoff' } : {}),
        bytes: JSON.stringify(result).length,
      }),
    );
    return result;
  };

/** What the person holds alone in the viewer's latest radar scan, if any. */
async function heldAlone(viewer: string, accountId: string) {
  const home = await getRadarHome(viewer).catch(() => undefined);
  const radar = home && !('error' in home) ? home.radar : null;
  const flags = radar ? radar.flags.filter((f) => f.holder.accountId === accountId) : [];
  return radar && flags.length ? { radar, flags } : undefined;
}

const handoffLink = (call: ActionCall, id: string | undefined, name: string) =>
  id ? batonLink(call, `/handoffs/${id}`, `Open your handoff for ${name} in Baton`) : batonLink(call, '/handoffs/new', `Start a handoff for ${name} in Baton`);

export const getPersonContext = action('get-person-context', async (payload, call) => {
  const who = await resolvePerson(payload.person, call);
  if (isResult(who)) return who;
  // What they hold now: always a live read (or one from the last 15 minutes), plus the latest radar scan.
  const [found, held, saved] = await Promise.all([livePack(call, who.person), heldAlone(call.viewer, who.person.accountId), savedHandoff(call.viewer, who.person.accountId, 'open')]);
  const baton = await handoffLink(call, saved?.id, who.person.name);
  return personContextAnswer(found.pack, found.source, { baton, ...(held ? { heldAlone: held } : {}) }, new Date());
});

export const getHandoffPack = action('get-handoff-pack', async (payload, call) => {
  const who = await resolvePerson(payload.person, call);
  if (isResult(who)) return who;
  // One call for a whole handoff: the pack, what they hold alone, and the first decisions.
  const [found, held] = await Promise.all([packFor(call, who.person), heldAlone(call.viewer, who.person.accountId)]);
  return handoffPackAnswer(found.pack, found.source, { baton: await handoffLink(call, found.handoffId, who.person.name), siteUrl: await site(call), ...(held ? { heldAlone: held } : {}) }, new Date(), found.review);
});

export const suggestSuccessors = action('suggest-successors', async (payload, call) => {
  const who = await resolvePerson(payload.person, call);
  if (isResult(who)) return who;
  const found = await packFor(call, who.person);
  const keys = new Set(Object.values(found.pack.sections).flatMap((items) => items.map((i) => i.key).filter(Boolean)));
  // An item the model named, if it's in the pack; else the work item the agent was opened on, if it is.
  const asked = workItemKey(payload.workItem);
  const fromJira = call.issueKey && keys.has(call.issueKey) ? call.issueKey : undefined;
  const workItem = asked ?? fromJira;
  return successorsAnswer(found.pack, found.source, { baton: await handoffLink(call, found.handoffId, who.person.name) }, new Date(), { ...(workItem ? { workItem } : {}), ...(found.review ? { review: found.review } : {}) });
});

export const getDecisions = action('get-decisions', async (payload, call) => {
  const who = await resolvePerson(payload.person, call);
  if (isResult(who)) return who;
  // Decisions stay true after a handoff, so a handed-over one counts here.
  const found = await savedPack(call, who.person.accountId, 'any');
  if (!found || found.source.kind !== 'handoff') return noDecisionsYet(who.person, { baton: await handoffLink(call, undefined, who.person.name) });
  return decisionsAnswer(found.pack, found.source, { baton: await handoffLink(call, found.handoffId, who.person.name), siteUrl: await site(call) }, new Date(), found.review);
});

export const findSinglePointsOfFailure = action('find-single-points-of-failure', async (payload, call) => {
  const home = await getRadarHome(call.viewer);
  if ('error' in home) throw new ActionFailure(home.error);
  const projects = home.places.projects;
  const radarLink = await batonLink(call, '/radar', 'Open the bus-factor radar in Baton');
  // `scope` was this input's name before 9.19.0; MCP clients that cached the old tool list still send it.
  const asked = payload.project ?? payload.scope;
  const scope = typeof asked === 'string' ? asked.trim() : '';

  let project = projects.find((p) => p.id === home.places.defaultProjectId);
  if (scope) {
    const m = matchProject(projects, scope);
    const space = home.places.confluence.spaces.find((s) => s.key.toLowerCase() === scope.toLowerCase() || s.name.toLowerCase() === scope.toLowerCase());
    if (Array.isArray(m)) {
      return {
        status: 'ambiguous',
        message: `"${scope}" matches ${m.length} projects. Ask which one.`,
        markdown: `"${md(scope)}" matches several projects:\n${m.map((p) => `- ${md(p.name)} (${md(p.key)})`).join('\n')}\n\nWhich one?`,
        data: { projects: m.map((p) => ({ key: p.key, name: p.name })) },
      };
    }
    // A Confluence space works too, when it's the space the latest scan used.
    project = m ?? (space && home.radar?.space?.id === space.id ? projects.find((p) => p.id === home.radar?.project.id) : undefined);
    if (!project) {
      return {
        status: 'not_found',
        message: `No Jira project you can browse matches "${scope}".`,
        markdown: `I couldn't find a Jira project you can browse called "${md(scope)}". Projects you can scan: ${projects
          .slice(0, 12)
          .map((p) => `${md(p.name)} (${md(p.key)})`)
          .join(', ')}${projects.length > 12 ? ` and ${projects.length - 12} more` : ''}.`,
        data: { projects: projects.slice(0, 30).map((p) => ({ key: p.key, name: p.name })) },
      };
    }
  }
  if (!project) return { status: 'none', message: 'There are no Jira projects you can browse.', markdown: "There are no Jira projects you can browse, so there's nothing to scan." };

  const cached = project.id === home.radar?.project.id ? home.radar : ((await getCachedRadar(call.viewer, project.id).catch(() => undefined)) ?? null);
  if (cached) return radarAnswer(cached, { kind: 'radar', scannedAt: cached.scannedAt, fresh: false }, { baton: radarLink }, new Date());

  // Never scanned: scan now, as the user, within the time left. The radar page finishes it if this can't.
  const resume = home.scan && !home.scan.done && home.scan.project.id === project.id;
  if (!resume) {
    const spaceId = project.id === home.places.defaultProjectId ? home.places.defaultSpaceId : null;
    const started = await startScan(call.viewer, call.cloudId, { projectId: project.id, spaceId });
    if ('error' in started) throw new ActionFailure(started.error);
  }
  let radar: Radar | undefined;
  while (!radar && Date.now() < call.deadline - 2_000) {
    const r = await runRadarStep(call.viewer, false, call.deadline - Date.now() - 2_500);
    if ('error' in r) throw new ActionFailure(r.error);
    if (r.radar) radar = r.radar;
    else if (r.scan.done) {
      const bad = r.scan.steps.find((s) => s.status === 'failed');
      throw new ActionFailure(`The scan stopped at "${bad?.label ?? 'a step'}"${bad?.error ? `: ${bad.error}` : ''}.`);
    } else if (r.busy) await sleep(1_000);
  }
  if (radar) return radarAnswer(radar, { kind: 'radar', scannedAt: radar.scannedAt, fresh: true }, { baton: radarLink }, new Date());
  return {
    status: 'partial',
    message: `Started scanning ${project.name}; it needs more time than a chat answer allows. The radar in Baton finishes it.`,
    markdown: `${md(project.name)} hasn't been scanned before, and the scan needs more time than a chat answer allows. ${radarLink.url ? `[${radarLink.label}](${radarLink.url})` : radarLink.label} to finish it, then ask me again.`,
    baton: radarLink,
  };
});
