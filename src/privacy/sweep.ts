// The weekly privacy job (manifest: scheduledTrigger). Tells Atlassian which accounts Baton stores names
// for, then refreshes the names that changed and erases those of closed accounts, everywhere they're stored.
//
// It runs without a user, so it's the one place Baton acts as the app: the report itself, and reading the
// current display name of people it already stores. It returns nothing and shows nothing to anyone.
//
// Not covered, because it's always gone within days: gathered text, scans in progress and the Rovo agent's
// cached packs (KEEP_DAYS.gathered and .cache).

import { privacy } from '@forge/api';
import kvs from '@forge/kvs';
import type { Radar } from '../core/busfactor';
import { dropMentions, FORMER_USER, KEEP_DAYS, renamePeople, REPORT_EVERY_MS, StoredPeople } from '../core/privacy';
import type { SeedState } from '../core/seedPlan';
import { allRecords, blobKeys, deleteBlob, deleteHandoff, deletePack, deleteReview, getAudit, getBlob, getExecution, getPack, getRecord, getReview, putAudit, putBlob, putExecution, putPack, putRecord, putReview, releaseRunLock, takeRunLock } from '../handoff/store';
import { currentNames } from '../jira/rest';
import { loadDemoState, saveDemoState } from '../seed/demoWorkspace';

const RADAR = /^radar:(.+):\d+$/;
const REPORTED_KEY = 'privacy:reported';
/** Longer than anything that builds or runs a handoff can take. */
const IN_USE_MS = 10 * 60 * 1000;
const log = (event: string, data: Record<string, unknown>) => console.log(JSON.stringify({ event, ...data }));
const reason = (e: unknown) => String((e as Error)?.message ?? (e as { status?: number })?.status ?? e).slice(0, 200);

async function readHandoff(id: string) {
  const [pack, review, exec, audit] = await Promise.all([getPack(id), getReview(id), getExecution(id), getAudit(id)]);
  return { pack, review, exec, audit };
}

async function collect(): Promise<StoredPeople> {
  const people = new StoredPeople();
  for await (const { id, record } of allRecords()) {
    // One unreadable handoff must not stop the report for everyone else.
    const parts = await readHandoff(id).catch((e) => void log('privacy.skipped', { place: 'handoff', error: reason(e) }));
    people.add(`handoff:${id}`, record.createdAt, [record, parts]);
  }
  for await (const key of blobKeys('radar:')) {
    const viewer = RADAR.exec(key)?.[1];
    const radar = viewer ? await getBlob<Radar>(key).catch(() => undefined) : undefined;
    if (radar) people.add(key, radar.scannedAt, [{ accountId: viewer }, radar]);
  }
  const demo = await loadDemoState().catch(() => undefined);
  if (demo) people.add('demo', demo.startedAt, demo);
  return people;
}

/** Returns what it did with one handoff. */
async function updateHandoff(id: string, names: ReadonlyMap<string, string>, closed: ReadonlySet<string>): Promise<'deleted' | 'updated' | 'unchanged' | 'busy' | 'gone'> {
  // Someone is building, reviewing or running it: leave it for next week rather than lose what they saved.
  if (!(await takeRunLock(id))) return 'busy';
  try {
    const record = await getRecord(id);
    if (!record) return 'gone';
    if (Date.now() - Date.parse(record.updatedAt) < IN_USE_MS) return 'busy';
    const ran = record.status === 'handing-over' || record.status === 'handed-over';
    const aboutClosed = closed.has(record.subjectId);
    // Nobody else can open it, or it was only a plan for someone whose account is gone.
    if (closed.has(record.createdBy) || (aboutClosed && !ran)) {
      await deleteHandoff(id);
      return 'deleted';
    }
    const { pack, review, exec, audit } = await readHandoff(id);
    const stored = { record, pack, review, exec, audit };
    const next = renamePeople(dropMentions(stored, closed), names);
    // Atlassian keeps reporting a change as long as our copy is older than it. Writing again would restart
    // the time this is kept for, so only write when a name is really different.
    if (next === stored) return 'unchanged';
    if (aboutClosed) {
      // The audit of what changed stays, without their name, their words or what was written about them.
      if (next.exec) {
        next.exec = { ...next.exec, decisions: [], risks: [], summary: [], items: next.exec.items.map((t) => ({ ...t, reasons: [] })) };
        delete next.exec.notCovered;
      }
      await Promise.all([deletePack(id), deleteReview(id)]);
    } else {
      const keep = ran ? KEEP_DAYS.run : KEEP_DAYS.draft;
      await Promise.all([next.pack ? putPack(id, next.pack, keep) : undefined, putReview(id, next.review, keep)]);
    }
    if (next.exec) await putExecution(id, next.exec);
    if (next.audit.length) await putAudit(id, next.audit);
    await putRecord(id, next.record);
    return 'updated';
  } finally {
    await releaseRunLock(id);
  }
}

async function updateRadar(key: string, names: ReadonlyMap<string, string>, closed: ReadonlySet<string>): Promise<'deleted' | 'updated' | 'unchanged' | 'gone'> {
  const viewer = RADAR.exec(key)?.[1];
  if (viewer && closed.has(viewer)) {
    await Promise.all([deleteBlob(key), deleteBlob(`radar-audit:${viewer}`), kvs.delete(`radar-latest:${viewer}`)]);
    return 'deleted';
  }
  const radar = await getBlob<Radar>(key);
  if (!radar) return 'gone';
  const next = renamePeople(radar, names);
  if (next === radar) return 'unchanged';
  await putBlob(key, next, KEEP_DAYS.radar);
  return 'updated';
}

export async function privacySweep(): Promise<void> {
  const started = Date.now();
  const last = await kvs.get<{ at: string }>(REPORTED_KEY);
  if (last && started - Date.parse(last.at) < REPORT_EVERY_MS) {
    log('privacy.sweep', { skipped: 'already reported this week' });
    return;
  }
  const people = await collect();
  if (!people.size) {
    log('privacy.sweep', { accounts: 0, ms: Date.now() - started });
    return;
  }
  let updates: Awaited<ReturnType<typeof privacy.reportPersonalData>>;
  try {
    updates = await privacy.reportPersonalData(people.report());
  } catch (e) {
    // Tried again next week; nothing stored is changed on a guess.
    console.error(JSON.stringify({ event: 'privacy.sweep', ok: false, accounts: people.size, error: reason(e) }));
    return;
  }
  await kvs.set(REPORTED_KEY, { at: new Date(started).toISOString() });
  const closed = new Set(updates.filter((u) => u.status === 'closed').map((u) => u.accountId));
  const changed = updates.filter((u) => u.status === 'updated').map((u) => u.accountId);
  // If Jira can't give the new names, the closed accounts are still erased; the rest is tried again next week.
  const fresh = changed.length
    ? await currentNames(changed).catch((e) => {
        console.error(JSON.stringify({ event: 'privacy.names', ok: false, error: reason(e) }));
        return new Map<string, string>();
      })
    : new Map<string, string>();
  const names = new Map<string, string>([...fresh, ...[...closed].map((id) => [id, FORMER_USER] as const)]);

  const results: Record<string, number> = {};
  for (const place of people.placesOf(names.keys())) {
    let result: string;
    try {
      if (place.startsWith('handoff:')) result = await updateHandoff(place.slice('handoff:'.length), names, closed);
      else if (place === 'demo') {
        const demo: SeedState | undefined = await loadDemoState();
        const renamed = demo && renamePeople(demo, names);
        // 'unknown' is Jira's own word for nobody: the demo workspace stays, without its creator's account.
        const next = renamed && closed.has(renamed.createdBy) ? { ...renamed, createdBy: 'unknown' } : renamed;
        if (next && next !== demo) await saveDemoState(next);
        result = !demo ? 'gone' : next === demo ? 'unchanged' : 'updated';
      } else result = await updateRadar(place, names, closed);
    } catch (e) {
      result = 'failed';
      console.error(JSON.stringify({ event: 'privacy.failed', place: place.split(':')[0], error: reason(e) }));
    }
    results[result] = (results[result] ?? 0) + 1;
  }
  // Counts only: which accounts changed isn't for the logs.
  log('privacy.sweep', { ok: true, accounts: people.size, closed: closed.size, changed: changed.length, places: results, ms: Date.now() - started });
}
