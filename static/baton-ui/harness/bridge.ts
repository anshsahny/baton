// Dev-only stand-in for @forge/bridge (aliased in vite.config.ts, mode "harness"). Resolvers answer
// from harness/data.ts. Pick a state with ?scenario=… and the theme with ?theme=dark.
//
// Scenarios: list (default), list-empty, list-loading, wizard, progress, ai-pending, review,
// save-error, failed, missing, live (the whole flow, simulated), handing-over, handed-over,
// panel (the issue panel, as the person who ran the handoff) and panel-viewer (as a new owner).
// Error states (Phase 9): load-error, list-error, stuck, busy, limits, empty-pack, boot-error, no-history, no-me.
// Setup: setup (demo workspace created), setup-error (both parts fail the first time).
// Radar: radar, radar-empty, radar-scanning, radar-clear, radar-error, radar-no-projects (harness/radar.ts).
// From review or live, "Hand over…" opens the confirmation in an iframe, as Forge's modal does, and
// running it is simulated by harness/run.ts.

import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';
import { pendingAi, type Pack } from '../../../src/core/handoff';
import { newSeedState, seedProgress, STEPS, type SeedFixture } from '../../../src/core/seedPlan';
import phoenix from '../../../src/seed/fixtures/phoenix.json';
import type { DemoView, HandoffView } from '../../../src/shared/defs';
import { buildDemo, IDS, listViews, PEOPLE, ReviewStore, steps, SUBJECT, view as viewOf } from './data';
import { radarHandlers } from './radar';
import { panel, preview, retry, runAll, start, step, viewOf as runView, type Run } from './run';

const params = new URLSearchParams(location.search);
const scenario = params.get('scenario') ?? 'list';
/** Set inside the confirmation iframe: what the opener passed as the modal's context. */
const modalContext = params.get('modal');
const never = () => new Promise<never>(() => undefined);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const demo = buildDemo();
const reviews = new ReviewStore();

const START: Record<string, string> = {
  wizard: '/handoffs/new',
  progress: `/handoffs/${IDS.gathering}`,
  'ai-pending': `/handoffs/${IDS.review}`,
  review: `/handoffs/${IDS.review}`,
  'save-error': `/handoffs/${IDS.review}`,
  'handing-over': `/handoffs/${IDS.review}`,
  'handed-over': `/handoffs/${IDS.review}`,
  failed: `/handoffs/${IDS.failed}`,
  missing: `/handoffs/${IDS.missing}`,
  'load-error': `/handoffs/${IDS.review}`,
  stuck: `/handoffs/${IDS.review}`,
  busy: `/handoffs/${IDS.review}`,
  limits: `/handoffs/${IDS.review}`,
  'empty-pack': `/handoffs/${IDS.review}`,
  'no-me': '/handoffs/new',
  setup: '/setup',
  'setup-error': '/setup',
  radar: '/radar',
  'radar-empty': '/radar',
  'radar-scanning': '/radar',
  'radar-clear': '/radar',
  'radar-error': '/radar',
  'radar-no-projects': '/radar',
};

// The live scenario: a handoff that gathers step by step, analyses, then gets its AI part.
const live = { step: 0, polls: 0, started: false };

async function liveView(): Promise<HandoffView> {
  const { ready, pending } = await demo;
  const base = viewOf(IDS.live, SUBJECT, { lastDay: '2026-12-19', createdAt: new Date().toISOString() });
  if (live.step < 5) return { ...base, status: 'gathering', steps: steps(live.step) };
  live.polls++;
  if (live.polls < 3) return { ...base, status: 'analysing' };
  const pack: Pack = live.polls < 6 ? pending : ready;
  return { ...base, pack, review: reviews.get(IDS.live), summary: undefined };
}

// Hand-overs by handoff id. handing-over / handed-over start with one under way or finished.
const runs = new Map<string, Run>();
const runsReady = demo.then(({ ready }) => {
  if (scenario !== 'handing-over' && scenario !== 'handed-over' && !scenario.startsWith('panel')) return;
  const run = start(IDS.review, ready, reviews.get(IDS.review), { projectId: '10001', spaceId: '98305' });
  if (scenario === 'handing-over') [0, 1].forEach(() => step(run));
  else runAll(run);
  runs.set(IDS.review, run);
});

/** A handoff's view with its hand-over, if it has one. */
function withRun(v: HandoffView): HandoffView {
  const run = runs.get(v.id);
  if (!run) return v;
  const exec = runView(run);
  const status = exec.state === 'running' ? 'handing-over' : 'handed-over';
  const execution = { state: exec.state, reassigned: exec.counts.reassigned, commented: exec.counts.commented, failed: exec.counts.failed, trackerKey: exec.tracker.key, ...(exec.finishedAt ? { finishedAt: exec.finishedAt } : {}) };
  return { ...v, status, execution: exec, ...(v.summary ? { summary: { ...v.summary, execution } } : {}) };
}

async function getHandoff(id: string): Promise<unknown> {
  await runsReady;
  return withRun((await getHandoffView(id)) as HandoffView);
}

/** The pack as it looks when sources were busy, when Baton stopped at its limits, or when there's nothing to find. */
function errorPack(ready: Pack): Pack {
  if (scenario === 'busy') return { ...ready, busy: true, gaps: { inFlightCode: ['pull requests'], commitments: ['goals and projects', 'meetings'] } };
  if (scenario === 'limits') {
    return { ...ready, limits: { openWork: "Sam has about 212 open work items. Baton read 100 of them, the earliest due dates first; the rest aren't included.", knowledge: 'Teamwork Graph has more than Baton reads at once, so some items may be missing here (pages they created).' } };
  }
  if (scenario === 'empty-pack') return { ...ready, sections: { openWork: [], inFlightCode: [], knowledge: [], commitments: [] }, risks: [], solo: true, gaps: {}, ai: { ...ready.ai!, decisions: [], summary: { overview: [], risks: [] } } };
  return ready;
}

let failures = 0;
/** Fails the first call, so "Try again" can be seen working. */
const failOnce = () => {
  if (failures++ === 0) throw new Error('There was an error invoking the function.');
};

async function getHandoffView(id: string): Promise<unknown> {
  const { ready, pending } = await demo;
  if (id === IDS.live) return liveView();
  const known = listViews(ready).find((h) => h.id === id);
  if (!known) return { error: 'No such handoff.' };
  if (scenario === 'progress' && id === IDS.gathering) return { ...known, steps: steps(2) };
  if (known.status !== 'ready') return known;
  if (scenario === 'stuck') return { ...known, status: 'failed', failure: "Building the pack didn't finish in time." };
  const pack = scenario === 'ai-pending' ? { ...pending, ai: pendingAi(new Date()) } : errorPack(ready);
  return { ...known, pack, review: reviews.get(id) };
}

const handlers: Record<string, (p: Record<string, unknown>) => Promise<unknown>> = {
  ...radarHandlers(scenario),
  getMe: async () => (scenario === 'no-me' ? { error: 'Jira did not answer (503).' } : SUBJECT),
  searchPeople: async ({ query }) => {
    await sleep(200);
    const q = String(query).toLowerCase();
    return { people: PEOPLE.filter((p) => p.name.toLowerCase().includes(q)) };
  },
  getDemoWorkspace: async () => {
    if (scenario === 'setup-error') failOnce();
    const finished = { ...newSeedState('acc-me', true, new Date()), status: 'complete' as const };
    return { status: 'complete', project: { key: 'PHX' }, space: { key: 'PHX' }, steps: STEPS.map((s) => ({ id: s.id, label: s.label, status: 'done', ms: 2400 })), progress: seedProgress(finished, phoenix as SeedFixture), teammates: ['Ada Stone', 'Alana Park', 'Cassi Moreau'], activeMs: 41_000 } satisfies DemoView;
  },
  runDiagnostics: async () => {
    if (scenario === 'setup-error' && failures < 3) {
      failures++;
      return { error: 'Jira did not answer (503).' };
    }
    return { user: 'Sam Rivera', environment: 'DEVELOPMENT', checks: [{ id: 'jira', title: 'Jira', status: 'ok', summary: 'Connected', ms: 120 }], overall: { status: 'ok', counts: { ok: 1 } }, ranAt: new Date().toISOString(), totalMs: 120 };
  },
  listHandoffs: async () => {
    if (scenario === 'list-loading') return never();
    if (scenario === 'list-error') failOnce();
    if (scenario === 'list-empty') return { handoffs: [] };
    await runsReady;
    const all = listViews((await demo).ready);
    return { handoffs: (live.started ? [await liveView(), ...all] : all).map(withRun) };
  },
  startHandoff: async () => {
    await sleep(400);
    Object.assign(live, { step: 0, polls: 0, started: true });
    return { id: IDS.live };
  },
  handoffStep: async ({ id }) => {
    if (scenario === 'progress' || id !== IDS.live) return never();
    await sleep(700);
    live.step++;
    return liveView();
  },
  getHandoff: async ({ id }) => {
    await sleep(150);
    if (scenario === 'load-error') failOnce();
    return getHandoff(String(id));
  },
  saveReview: async ({ id, items, decisions }) => {
    await sleep(250);
    if (scenario === 'save-error') return { error: 'Baton couldn’t reach storage. Try again in a moment.' };
    const { ready } = await demo;
    return reviews.save(String(id), ready, { items, decisions });
  },
  previewHandOver: async ({ id }) => {
    await sleep(900);
    return preview(String(id), errorPack((await demo).ready), reviews.get(String(id)));
  },
  startHandOver: async ({ id, projectId, spaceId }) => {
    await sleep(600);
    runs.set(String(id), start(String(id), (await demo).ready, reviews.get(String(id)), { projectId: String(projectId), spaceId: spaceId === null ? null : String(spaceId) }));
    return getHandoff(String(id));
  },
  handOverStep: async ({ id }) => {
    if (scenario === 'handing-over') return never();
    await sleep(900);
    const run = runs.get(String(id));
    if (run) step(run);
    return getHandoff(String(id));
  },
  retryHandOver: async ({ id }) => {
    await sleep(400);
    const run = runs.get(String(id));
    if (!run || !retry(run)) return { error: 'Nothing failed, so there is nothing to retry.' };
    return getHandoff(String(id));
  },
  getHandoffPanel: async () => {
    await runsReady;
    await sleep(300);
    const run = runs.get(IDS.review);
    if (!run) return { kind: 'none' };
    const viewer = scenario === 'panel-viewer' ? run.exec.items.find((t) => t.successor && t.action === 'reassign')!.successor! : run.exec.by;
    return panel(run, scenario !== 'panel-viewer', viewer);
  },
};

type Invoke = (name: string, payload?: Record<string, unknown>) => Promise<never>;
// The confirmation iframe shares the opener's simulated state, as both share the real backend.
const host = window as unknown as { __harnessInvoke?: Invoke; __harnessCloseModal?: (payload: unknown) => void };
const parent = window.parent as unknown as typeof host;

export function makeInvoke<_Defs>(): Invoke {
  if (modalContext && parent.__harnessInvoke) return parent.__harnessInvoke;
  return (host.__harnessInvoke = (name: string, payload?: Record<string, unknown>) => {
    const h = handlers[name];
    if (!h) return Promise.reject(new Error(`[harness] no resolver "${name}"`));
    return h(payload ?? {}) as Promise<never>;
  });
}

type Listener = (u: { location: { pathname: string } }) => void;
const listeners = new Set<Listener>();
const history = {
  location: { pathname: START[scenario] ?? '/handoffs' },
  push(pathname: string) {
    history.location = { pathname };
    listeners.forEach((l) => l({ location: { pathname } }));
  },
  listen(l: Listener) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export const view = {
  theme: { enable: async () => scenario === 'boot-error' ? Promise.reject(new Error('no bridge')) : void (await setGlobalTheme({ colorMode: params.get('theme') === 'dark' ? 'dark' : 'light', light: 'light', dark: 'dark' })) },
  getContext: async () => ({
    moduleKey: scenario.startsWith('panel') ? 'baton-handoff-panel' : 'baton-page',
    ...(modalContext ? { extension: { modal: JSON.parse(modalContext) } } : {}),
  }),
  createHistory: async () => {
    if (scenario === 'no-history') throw new Error('The page’s address isn’t available.');
    return history;
  },
  close: async (payload?: unknown) => parent.__harnessCloseModal?.(payload),
};

/** Forge's modal: this app again, in an iframe over the page, with `extension.modal` set. */
export class Modal {
  constructor(private opts: { context?: unknown; onClose?: (payload: unknown) => void; size?: unknown; closeOnOverlayClick?: boolean }) {}
  async open() {
    const blanket = document.createElement('div');
    Object.assign(blanket.style, { position: 'fixed', inset: '0', display: 'grid', placeItems: 'center', background: 'var(--ds-blanket)', zIndex: '500' });
    const frame = document.createElement('iframe');
    const url = new URL(location.href);
    url.searchParams.set('modal', JSON.stringify(this.opts.context ?? null));
    frame.src = url.toString();
    frame.title = 'Baton dialog';
    Object.assign(frame.style, { width: '800px', maxWidth: '95vw', height: '80vh', border: '0', borderRadius: '8px', background: 'var(--ds-surface-overlay)', boxShadow: 'var(--ds-shadow-overlay)' });
    blanket.appendChild(frame);
    document.body.appendChild(blanket);
    host.__harnessCloseModal = (payload: unknown) => {
      blanket.remove();
      this.opts.onClose?.(payload);
    };
  }
}

/** Shown as a small fixed banner, standing in for the product's flag. */
export function showFlag(o: { id: string | number; title?: string; description?: string; type?: string }) {
  const el = document.createElement('div');
  el.setAttribute('role', 'alert');
  el.textContent = `${o.title ?? ''} ${o.description ?? ''}`;
  Object.assign(el.style, { position: 'fixed', bottom: '16px', left: '16px', maxWidth: '360px', padding: '12px 16px', borderRadius: '6px', background: 'var(--ds-background-danger-bold)', color: 'var(--ds-text-inverse)', font: 'var(--ds-font-body)', zIndex: '1000' });
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 6000);
  return { close: async () => el.remove() };
}

export const router = {
  open: async (target: unknown) => console.info('[harness] router.open', target),
  navigate: async (target: unknown) => console.info('[harness] router.navigate', target),
};
