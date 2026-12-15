// The weekly privacy job end to end, over an in-memory copy of Forge storage: it deletes and rewrites what
// people stored, and it can't be run by hand, so what it leaves behind is checked here.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const plain = new Map<string, unknown>();
  const entities = new Map<string, unknown>();
  const ttl = new Map<string, { value: number; unit: string } | undefined>();
  const copy = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
  const query = (from: Map<string, unknown>, prefix = '') => {
    let size = 10;
    let at = 0;
    const q = {
      index: () => q,
      where: (_: string, c: { prefix: string }) => query(from, c.prefix),
      limit: (n: number) => ((size = n), q),
      cursor: (c: string) => ((at = Number(c)), q),
      async getMany() {
        const all = [...from].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1));
        return { results: copy(all.slice(at, at + size).map(([key, value]) => ({ key, value }))), ...(at + size < all.length ? { nextCursor: String(at + size) } : {}) };
      },
    };
    return q;
  };
  const table = (m: Map<string, unknown>) => ({
    get: async (k: string) => copy(m.get(k)),
    async set(k: string, v: unknown, o?: { keyPolicy?: string; ttl?: { value: number; unit: string } }) {
      if (o?.keyPolicy === 'FAIL_IF_EXISTS' && m.has(k)) throw new Error('exists');
      m.set(k, copy(v));
      ttl.set(k, o?.ttl);
    },
    delete: async (k: string) => void m.delete(k),
    query: () => query(m),
  });
  const kvs = { ...table(plain), entity: () => table(entities) };
  return {
    plain,
    entities,
    ttl,
    kvs,
    reported: [] as Array<Array<{ accountId: string; updatedAt: string }>>,
    updates: [] as Array<{ accountId: string; status: 'closed' | 'updated' }>,
    reportError: null as Error | null,
    names: async (_: readonly string[]): Promise<Map<string, string>> => new Map(),
  };
});

vi.mock('@forge/kvs', () => ({ default: fake.kvs, kvs: fake.kvs, Sort: { DESC: 'DESC' }, WhereConditions: { beginsWith: (prefix: string) => ({ prefix }) } }));
vi.mock('@forge/api', () => ({
  default: {},
  route: () => '',
  privacy: {
    reportPersonalData: async (accounts: Array<{ accountId: string; updatedAt: string }>) => {
      if (fake.reportError) throw fake.reportError;
      fake.reported.push(accounts);
      return fake.updates.filter((u) => accounts.some((a) => a.accountId === u.accountId));
    },
  },
}));
vi.mock('../src/jira/rest', () => ({ currentNames: (ids: readonly string[]) => fake.names(ids) }));
vi.mock('../src/confluence/rest', () => ({}));

import { buildRadar } from '../src/core/busfactor';
import { contentFor, newExecution, planItems } from '../src/core/execute';
import { newSteps, type HandoffRecord, type Pack } from '../src/core/handoff';
import { buildPack } from '../src/core/pack';
import { FORMER_USER, KEEP_DAYS } from '../src/core/privacy';
import { emptyReview } from '../src/core/review';
import { newSeedState } from '../src/core/seedPlan';
import { getAudit, getBlob, getExecution, getPack, getRecord, putAudit, putBlob, putContext, putExecution, putPack, putRecord, putReview } from '../src/handoff/store';
import { privacySweep } from '../src/privacy/sweep';
import { loadDemoState, saveDemoState } from '../src/seed/demoWorkspace';
import { ADA, ALANA, CASSI, demoContext, ME, NOW } from './handoffContext';
import { seededRadarInput } from './radarFixture';

const CREATED = '2026-12-01T10:00:00.000Z';
const ids = { draft: 'draft-1', run: 'run-1' };
const RADAR_KEY = `radar:${ALANA.accountId}:10000`;

/** Alana planned two handoffs for Sam, and ran one; Alana scanned a project; Sam made the demo workspace. */
async function store(): Promise<Pack> {
  const pack = buildPack(demoContext({ sources: demoContext().sources.map((s) => (s.id === 'jiraOpenWork' ? { ...s, more: true } : s)) }), { now: NOW });
  pack.ai = {
    status: 'ready', startedAt: CREATED, decisionsStatus: 'ok', documents: 1, rejected: 0, summaryStatus: 'ok', calls: [], inputTokens: 0, outputTokens: 0,
    decisions: [{ id: 'd1', decision: 'Ada reviews retries.', quote: 'Ada reviews these from now on.', sourceId: 'comment:1', sourceKind: 'comment', sourceTitle: 'Retries', key: 'PHX-5' }],
    summary: { overview: [{ text: 'Sam owns the card retry work.', refs: [] }], risks: [] },
  };
  const base: HandoffRecord = { createdBy: ALANA.accountId, subjectId: ME.accountId, subjectName: ME.name, reason: 'departure', status: 'ready', createdAt: CREATED, updatedAt: CREATED, steps: newSteps() };
  await putRecord(ids.draft, base);
  await putPack(ids.draft, pack);
  const items = planItems(pack);
  const exec = newExecution({ handoffId: ids.run, by: ALANA, subject: ME, reason: 'departure', now: NOW, project: { id: '1', key: 'PHX', name: 'Phoenix' }, space: null, items, content: contentFor(pack, emptyReview(), items) });
  Object.assign(exec.tracker, { status: 'done', key: 'PHX-120', id: '10120' });
  await putRecord(ids.run, { ...base, status: 'handed-over' });
  await putPack(ids.run, pack, KEEP_DAYS.run);
  await putReview(ids.run, emptyReview(), KEEP_DAYS.run);
  await putExecution(ids.run, exec);
  await putAudit(ids.run, [{ at: CREATED, by: ALANA.accountId, action: 'item.reassign', target: 'PHX-5', before: ME.name, after: CASSI.name, ok: true }]);
  await putBlob(RADAR_KEY, buildRadar(seededRadarInput(ME, [ADA, ALANA, CASSI], new Date(CREATED), 'https://example.atlassian.net'), new Date(CREATED)), KEEP_DAYS.radar);
  await saveDemoState({ ...newSeedState(ME.accountId, true, new Date(CREATED)), teammates: [{ accountId: ADA.accountId, displayName: ADA.name }] });
  return pack;
}

/** Everything stored, readable, as one string. */
async function everything(): Promise<string> {
  const handoffs = await Promise.all(Object.values(ids).map(async (id) => [await getRecord(id), await getPack(id), await getExecution(id), await getAudit(id)]));
  return JSON.stringify([handoffs, await getBlob(RADAR_KEY), await loadDemoState()]);
}
const logged = () => vi.mocked(console.log).mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>).filter((e) => e.event === 'privacy.sweep');

beforeEach(async () => {
  fake.plain.clear();
  fake.entities.clear();
  fake.ttl.clear();
  fake.reported = [];
  fake.updates = [];
  fake.reportError = null;
  fake.names = async () => new Map();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('privacySweep', () => {
  it('reports everyone stored, changes nothing when nothing changed, and reports once a week', async () => {
    await store();
    const before = new Map(fake.plain);
    await privacySweep();
    expect(fake.reported).toHaveLength(1);
    expect(fake.reported[0].map((a) => a.accountId).sort()).toEqual([ADA, ALANA, CASSI, ME].map((p) => p.accountId).sort());
    expect(new Set(fake.reported[0].map((a) => a.updatedAt))).toEqual(new Set([CREATED]));
    for (const [k, v] of before) expect(fake.plain.get(k)).toEqual(v);

    await privacySweep();
    expect(fake.reported).toHaveLength(1);
    expect(logged().at(-1)).toMatchObject({ skipped: 'already reported this week' });

    fake.plain.set('privacy:reported', { at: new Date(Date.now() - 7 * 86_400_000).toISOString() });
    await privacySweep();
    expect(fake.reported).toHaveLength(2);
  });

  it('does nothing on a site with nothing stored', async () => {
    await privacySweep();
    expect(fake.reported).toHaveLength(0);
    expect(logged()[0]).toMatchObject({ accounts: 0 });
  });

  it('writes a changed name everywhere, and keeps how long things are kept', async () => {
    await store();
    fake.updates = [{ accountId: CASSI.accountId, status: 'updated' }];
    fake.names = async () => new Map([[CASSI.accountId, 'Cassi Okoro']]);
    await privacySweep();
    const all = await everything();
    expect(all).not.toContain(CASSI.name);
    expect(all).toContain('Cassi Okoro');
    expect(all).toContain(ME.name);
    expect(fake.ttl.get(`handoff-pack:${ids.run}`)).toEqual({ value: KEEP_DAYS.run, unit: 'DAYS' });
    expect(fake.ttl.get(`handoff-pack:${ids.draft}`)).toEqual({ value: KEEP_DAYS.draft, unit: 'DAYS' });
    expect(logged().at(-1)).toMatchObject({ ok: true, changed: 1, closed: 0 });
  });

  it('erases a teammate whose account was closed, and does not report them again', async () => {
    await store();
    fake.updates = [{ accountId: ADA.accountId, status: 'closed' }];
    await privacySweep();
    const all = await everything();
    expect(all).not.toMatch(/\bAda\b/);
    expect(all).toContain(FORMER_USER);
    expect(await getRecord(ids.draft)).toBeDefined();

    fake.plain.delete('privacy:reported');
    await privacySweep();
    expect(fake.reported[1].map((a) => a.accountId)).not.toContain(ADA.accountId);
  });

  it('when the person handing over is gone: deletes the plan, keeps the audit of the run without them', async () => {
    await store();
    fake.updates = [{ accountId: ME.accountId, status: 'closed' }];
    await privacySweep();
    expect(await getRecord(ids.draft)).toBeUndefined();
    expect([...fake.plain.keys()].filter((k) => k.includes(ids.draft))).toEqual([]);
    const exec = await getExecution(ids.run);
    expect(exec!.tracker.key).toBe('PHX-120');
    expect(exec!.items.length).toBeGreaterThan(0);
    expect(await getPack(ids.run)).toBeUndefined();
    expect((await getAudit(ids.run))[0]).toMatchObject({ target: 'PHX-5', before: FORMER_USER, after: CASSI.name });
    expect(await everything()).not.toMatch(/\bSam\b/);
    expect((await loadDemoState())!.createdBy).toBe('unknown');

    fake.plain.delete('privacy:reported');
    await privacySweep();
    expect(fake.reported[1].map((a) => a.accountId)).not.toContain(ME.accountId);
  });

  it('when the person who made them is gone: deletes their handoffs and radars', async () => {
    await store();
    await putContext(ids.draft, demoContext());
    fake.updates = [{ accountId: ALANA.accountId, status: 'closed' }];
    await privacySweep();
    expect(fake.entities.size).toBe(0);
    expect([...fake.plain.keys()].sort()).toEqual(['demo:workspace', 'privacy:reported']);
  });

  it('leaves a handoff someone is using right now, and one being run', async () => {
    await store();
    await putRecord(ids.draft, { ...(await getRecord(ids.draft))!, updatedAt: new Date().toISOString() });
    fake.plain.set(`handoff-run-lock:${ids.run}`, { at: new Date().toISOString() });
    fake.updates = [{ accountId: ALANA.accountId, status: 'closed' }];
    await privacySweep();
    expect(await getRecord(ids.draft)).toBeDefined();
    expect(await getRecord(ids.run)).toBeDefined();
    expect(logged().at(-1)).toMatchObject({ places: { busy: 2, deleted: 1 } });
  });

  it('changes nothing when the report fails, and still erases closed accounts when names cannot be read', async () => {
    await store();
    const before = await everything();
    fake.reportError = new Error('403');
    await privacySweep();
    expect(await everything()).toBe(before);
    expect(fake.plain.has('privacy:reported')).toBe(false);

    fake.reportError = null;
    fake.updates = [{ accountId: ADA.accountId, status: 'closed' }, { accountId: CASSI.accountId, status: 'updated' }];
    fake.names = async () => Promise.reject(new Error('503'));
    await privacySweep();
    const all = await everything();
    expect(all).not.toMatch(/\bAda\b/);
    expect(all).toContain(CASSI.name);
  });

  it('never logs a name or an account id', async () => {
    await store();
    fake.updates = [{ accountId: ADA.accountId, status: 'closed' }, { accountId: CASSI.accountId, status: 'updated' }];
    await privacySweep();
    const out = JSON.stringify([vi.mocked(console.log).mock.calls, vi.mocked(console.error).mock.calls]);
    for (const p of [ADA, ALANA, CASSI, ME]) {
      expect(out).not.toContain(p.accountId);
      expect(out).not.toContain(p.name);
    }
  });
});
