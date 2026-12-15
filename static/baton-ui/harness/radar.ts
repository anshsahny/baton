// Dev-only radar for the harness: the seeded demo workspace (test/radarFixture.ts) run through the real
// ranking, with a scan that steps like the real one and a simulated "Plan a shadow".
//
// Scenarios: radar (a finished scan), radar-empty (never scanned), radar-scanning (stuck on page
// editors), radar-clear (nothing depends on one person), radar-error (the first load fails),
// radar-no-projects (a site with nothing in it, and Baton not on Confluence).

import { buildRadar, RADAR_STEPS, shadowSummary, type Radar } from '../../../src/core/busfactor';
import type { RadarHome, RadarScanView, ShadowPlan, ShadowResult } from '../../../src/shared/defs';
import { ADA, ALANA, CASSI, ME } from '../../../test/handoffContext';
import { seededRadarInput } from '../../../test/radarFixture';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise<never>(() => undefined);
const SITE = 'https://example.atlassian.net';
const PROJECT = { id: '10000', key: 'PHX', name: 'Phoenix Payments' };
const SPACE = { id: '20000', key: 'PHX', name: 'Phoenix Payments' };

const fresh = (): Radar => buildRadar(seededRadarInput(ME, [ADA, ALANA, CASSI], new Date(), SITE), new Date());

export function radarHandlers(scenario: string): Record<string, (p: Record<string, unknown>) => Promise<unknown>> {
  let radar: Radar | null = scenario === 'radar-empty' || scenario === 'radar-scanning' ? null : scenario === 'radar-clear' ? { ...fresh(), flags: [], people: [] } : fresh();
  let scan: RadarScanView | null =
    scenario === 'radar-scanning'
      ? {
          id: 'scan-1',
          startedAt: new Date().toISOString(),
          project: PROJECT,
          space: SPACE,
          steps: RADAR_STEPS.map((s) => ({
            id: s.id,
            label: s.label,
            status: s.id === 'work' ? ('done' as const) : ('pending' as const),
            ...(s.id === 'work' ? { summary: '5 open epics, 23 work items' } : {}),
          })),
          done: false,
        }
      : null;
  let failures = 0;
  const SUMMARY = {
    work: '5 open epics, 23 work items',
    pages: '8 pages: 8 from Teamwork Graph, 0 from page history',
    people: '4 people (4 looked up)',
  } as const;

  return {
    getRadar: async ({ projectId }) => {
      await sleep(250);
      if (scenario === 'radar-error' && failures++ === 0) throw new Error('There was an error invoking the function.');
      if (scenario === 'radar-no-projects') return { places: { projects: [], confluence: { access: 'not-connected', spaces: [] }, defaultSpaceId: null }, radar: null, scan: null } satisfies RadarHome;
      const home: RadarHome = {
        places: {
          projects: [PROJECT, { id: '10001', key: 'MOBL', name: 'Mobile app' }],
          confluence: { access: 'ok', spaces: [SPACE] },
          defaultProjectId: PROJECT.id,
          defaultSpaceId: SPACE.id,
        },
        radar: !projectId || projectId === PROJECT.id ? radar : null,
        scan,
      };
      return home;
    },
    startRadarScan: async ({ projectId, spaceId }) => {
      await sleep(200);
      scan = {
        id: 'scan-2',
        startedAt: new Date().toISOString(),
        project: projectId === '10001' ? { id: '10001', key: 'MOBL', name: 'Mobile app' } : PROJECT,
        space: spaceId ? SPACE : null,
        steps: RADAR_STEPS.map((s) => ({
          id: s.id,
          label: s.label,
          status: s.id === 'pages' && !spaceId ? ('skipped' as const) : ('pending' as const),
          ...(s.id === 'pages' && !spaceId ? { summary: 'No Confluence space chosen' } : {}),
        })),
        done: false,
      };
      return scan;
    },
    radarStep: async () => {
      if (scenario === 'radar-scanning') return never();
      await sleep(700);
      if (!scan) return { error: 'No scan is running.' };
      const next = scan.steps.find((s) => s.status === 'pending');
      if (next) {
        next.status = 'done';
        next.summary = SUMMARY[next.id];
      }
      scan = {
        ...scan,
        steps: [...scan.steps],
        done: !scan.steps.some((s) => s.status === 'pending'),
      };
      if (scan.done) {
        radar = scan.project.id === PROJECT.id ? fresh() : { ...fresh(), project: scan.project, flags: [], people: [] };
        return { scan, radar };
      }
      return { scan };
    },
    getShadowPlan: async ({ flagId }) => {
      await sleep(300);
      const flag = radar?.flags.find((f) => f.id === flagId);
      if (!flag || !radar)
        return {
          error: "That item isn't on your latest scan. Scan again, then plan the shadow.",
        };
      const plan: ShadowPlan = {
        flag,
        project: radar.project,
        by: ME,
        issueType: 'Task',
        summary: shadowSummary(flag),
        blockers: [],
      };
      return plan;
    },
    planShadow: async ({ flagId, accountId }) => {
      await sleep(700);
      const flag = radar?.flags.find((f) => f.id === flagId);
      if (!flag || !radar) return { error: "That item isn't on your latest scan." };
      const person = [ME, ADA, ALANA, CASSI].find((p) => p.accountId === accountId) ?? { accountId: String(accountId), name: 'Devon Okafor' };
      const key = `PHX-${29 + radar.flags.filter((f) => f.shadow).length}`;
      flag.shadow = {
        key,
        url: `${SITE}/browse/${key}`,
        assignee: person,
        status: 'To Do',
        done: false,
      };
      const result: ShadowResult = {
        key,
        url: `${SITE}/browse/${key}`,
        assignee: person,
        existing: false,
        notes: [],
        radar,
      };
      return result;
    },
  };
}
