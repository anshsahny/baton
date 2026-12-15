// Handoff storage. The record (status, steps, summary) lives in the `handoff` custom entity, indexed by
// creator, so a user can list their own handoffs. The gathered context and the pack can be large, so
// they're gzipped and split across plain KVS keys (values are capped at 240 KiB).
//
// Records are private to their creator: everything in them was read as that user (CLAUDE.md:
// never widen what someone can see). Callers check `createdBy` before returning anything.

import kvs, { Sort, WhereConditions } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { splitChunks, type GatheredContext, type HandoffRecord, type Pack } from '../core/handoff';
import type { AuditEntry, Execution } from '../core/execute';
import { KEEP_DAYS } from '../core/privacy';
import { emptyReview, type Review } from '../core/review';

const ENTITY = 'handoff';
/** base64 is ASCII, so 180k characters stay well under the 240 KiB value limit. */
const CHUNK = 180_000;

const entity = () => kvs.entity<HandoffRecord>(ENTITY);
const days = (value: number) => ({ value, unit: 'DAYS' as const });

export const newHandoffId = () => randomUUID();

/** Drops empty strings and undefined values: entity string attributes must be non-empty. */
function clean(rec: HandoffRecord): HandoffRecord {
  return Object.fromEntries(Object.entries(rec).filter(([, v]) => v !== undefined && v !== '')) as unknown as HandoffRecord;
}

export const getRecord = (id: string) => entity().get(id);
/** Every write starts the clock again. A handoff that ran is kept longer: its record is the audit of what changed. */
const ran = (rec: HandoffRecord) => rec.status === 'handing-over' || rec.status === 'handed-over';
export const putRecord = (id: string, rec: HandoffRecord) => entity().set(id, clean(rec), { ttl: days(ran(rec) ? KEEP_DAYS.run : KEEP_DAYS.draft) });

/** Every handoff on this site, whoever made it: only for the privacy job, which returns nothing to anyone. */
export async function* allRecords(): AsyncGenerator<{ id: string; record: HandoffRecord }> {
  let cursor: string | undefined;
  do {
    const q = entity().query().index('by-key').limit(50);
    const res = await (cursor ? q.cursor(cursor) : q).getMany();
    for (const r of res.results) yield { id: r.key, record: r.value };
    cursor = res.nextCursor;
  } while (cursor);
}

export async function listRecords(createdBy: string, limit = 20): Promise<Array<{ id: string; record: HandoffRecord }>> {
  const res = await entity().query().index('by-creator', { partition: [createdBy] }).sort(Sort.DESC).limit(limit).getMany();
  return res.results.map((r) => ({ id: r.key, record: r.value }));
}

interface BlobHead {
  chunks: number;
  bytes: number;
}

/** `keepDays`: KVS deletes it after that (within 48 hours), unless it's written again first. */
export async function putBlob(key: string, value: unknown, keepDays: number): Promise<number> {
  const options = { ttl: days(keepDays) };
  const json = JSON.stringify(value);
  const parts = splitChunks(gzipSync(Buffer.from(json, 'utf8')).toString('base64'), CHUNK);
  // Chunks first, then the head, so a reader never sees a head without its chunks.
  await Promise.all(parts.map((p, i) => kvs.set(`${key}:${i}`, p, options)));
  const old = await kvs.get<BlobHead>(key);
  await kvs.set<BlobHead>(key, { chunks: parts.length, bytes: json.length }, options);
  if (old) await Promise.all(Array.from({ length: Math.max(0, old.chunks - parts.length) }, (_, i) => kvs.delete(`${key}:${parts.length + i}`)));
  return json.length;
}

export class IncompleteBlob extends Error {}

export async function deleteBlob(key: string): Promise<void> {
  const head = await kvs.get<BlobHead>(key);
  if (!head) return;
  await kvs.delete(key); // the head first, so a reader never sees one without its chunks
  await Promise.all(Array.from({ length: head.chunks }, (_, i) => kvs.delete(`${key}:${i}`)));
}

/** Keys of the blobs under `prefix` (their chunks, which hold text, are left out). Only for the privacy job. */
export async function* blobKeys(prefix: string): AsyncGenerator<string> {
  let cursor: string | undefined;
  do {
    const q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(20);
    const res = await (cursor ? q.cursor(cursor) : q).getMany<unknown>();
    for (const r of res.results) if (typeof r.value === 'object' && r.value !== null && 'chunks' in r.value) yield r.key;
    cursor = res.nextCursor;
  } while (cursor);
}

export async function getBlob<T>(key: string): Promise<T | undefined> {
  const head = await kvs.get<BlobHead>(key);
  if (!head) return undefined;
  const parts = await Promise.all(Array.from({ length: head.chunks }, (_, i) => kvs.get<string>(`${key}:${i}`)));
  if (parts.some((p) => typeof p !== 'string')) throw new IncompleteBlob('Some of the stored data is missing.');
  return JSON.parse(gunzipSync(Buffer.from(parts.join(''), 'base64')).toString('utf8')) as T;
}

const contextKey = (id: string) => `handoff-ctx:${id}`;
const packKey = (id: string) => `handoff-pack:${id}`;

/** Raw text of comments and pages: deleted as soon as the pack is built, and after a day if it never is. */
export const putContext = (id: string, ctx: GatheredContext) => putBlob(contextKey(id), ctx, KEEP_DAYS.gathered);
export const getContext = (id: string) => getBlob<GatheredContext>(contextKey(id));
export const deleteContext = (id: string) => deleteBlob(contextKey(id));
export const putPack = (id: string, pack: Pack, keepDays: number = KEEP_DAYS.draft) => putBlob(packKey(id), pack, keepDays);
/** undefined when it's gone or half expired: the page then offers to rebuild it. */
export const getPack = (id: string) =>
  getBlob<Pack>(packKey(id)).catch((e: unknown) => {
    if (e instanceof IncompleteBlob) return undefined;
    throw e;
  });

/** The run of a reviewed handoff (Phase 6) and its audit log. Both can grow with the pack: blobs. */
const execKey = (id: string) => `handoff-exec:${id}`;
const auditKey = (id: string) => `handoff-audit:${id}`;
export const putExecution = (id: string, exec: Execution) => putBlob(execKey(id), exec, KEEP_DAYS.run);
export const getExecution = (id: string) => getBlob<Execution>(execKey(id));
export const getAudit = async (id: string): Promise<AuditEntry[]> => (await getBlob<AuditEntry[]>(auditKey(id))) ?? [];
export async function appendAudit(id: string, entries: readonly AuditEntry[]): Promise<void> {
  if (!entries.length) return;
  await putAudit(id, [...(await getAudit(id)), ...entries]);
}
export const putAudit = (id: string, entries: readonly AuditEntry[]) => putBlob(auditKey(id), entries, KEEP_DAYS.run);

/**
 * One run step at a time per handoff (two tabs, or a double click). Expires on its own, so a step that
 * dies can't block the handoff for longer than a resolver can run.
 */
export async function takeLock(key: string, seconds = 40): Promise<boolean> {
  try {
    await kvs.set(key, { at: new Date().toISOString() }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: seconds, unit: 'SECONDS' } });
    return true;
  } catch (e) {
    const held = await kvs.get(key).catch(() => undefined);
    if (held) return false;
    // Not a held lock: a storage error. Log it and go on rather than blocking the run.
    console.warn(JSON.stringify({ event: 'store.lock', key: key.split(':')[0], error: String((e as Error)?.message ?? e).slice(0, 200) }));
    return true;
  }
}
export const releaseLock = (key: string) => kvs.delete(key).catch(() => undefined);
export const takeRunLock = (id: string) => takeLock(`handoff-run-lock:${id}`);
export const releaseRunLock = (id: string) => releaseLock(`handoff-run-lock:${id}`);

/** The reviewer's choices: small (only changes from the defaults), so one plain key. */
const reviewKey = (id: string) => `handoff-review:${id}`;
export const getReview = async (id: string): Promise<Review> => ((await kvs.get<Review>(reviewKey(id))) as Review | undefined) ?? emptyReview();
export const putReview = (id: string, review: Review, keepDays: number = KEEP_DAYS.draft) => kvs.set(reviewKey(id), review, { ttl: days(keepDays) });
export const deleteReview = (id: string) => kvs.delete(reviewKey(id));
export const deletePack = (id: string) => deleteBlob(packKey(id));

/** Everything stored for a handoff. What it changed in Jira and Confluence stays there. */
export async function deleteHandoff(id: string): Promise<void> {
  await Promise.all([deleteBlob(contextKey(id)), deletePack(id), deleteBlob(execKey(id)), deleteBlob(auditKey(id)), deleteReview(id)]);
  await entity().delete(id);
}
