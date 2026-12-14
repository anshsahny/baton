// Handoff storage. The record (status, steps, summary) lives in the `handoff` custom entity, indexed by
// creator, so a user can list their own handoffs. The gathered context and the pack can be large, so
// they're gzipped and split across plain KVS keys (values are capped at 240 KiB).
//
// Records are private to their creator: everything in them was read as that user (CLAUDE.md:
// never widen what someone can see). Callers check `createdBy` before returning anything.

import kvs, { Sort } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { splitChunks, type GatheredContext, type HandoffRecord, type Pack } from '../core/handoff';
import type { AuditEntry, Execution } from '../core/execute';
import { emptyReview, type Review } from '../core/review';

const ENTITY = 'handoff';
/** base64 is ASCII, so 180k characters stay well under the 240 KiB value limit. */
const CHUNK = 180_000;

const entity = () => kvs.entity<HandoffRecord>(ENTITY);

export const newHandoffId = () => randomUUID();

/** Drops empty strings and undefined values: entity string attributes must be non-empty. */
function clean(rec: HandoffRecord): HandoffRecord {
  return Object.fromEntries(Object.entries(rec).filter(([, v]) => v !== undefined && v !== '')) as unknown as HandoffRecord;
}

export const getRecord = (id: string) => entity().get(id);
export const putRecord = (id: string, rec: HandoffRecord) => entity().set(id, clean(rec));

export async function listRecords(createdBy: string, limit = 20): Promise<Array<{ id: string; record: HandoffRecord }>> {
  const res = await entity().query().index('by-creator', { partition: [createdBy] }).sort(Sort.DESC).limit(limit).getMany();
  return res.results.map((r) => ({ id: r.key, record: r.value }));
}

interface BlobHead {
  chunks: number;
  bytes: number;
}

export async function putBlob(key: string, value: unknown): Promise<number> {
  const json = JSON.stringify(value);
  const parts = splitChunks(gzipSync(Buffer.from(json, 'utf8')).toString('base64'), CHUNK);
  // Chunks first, then the head, so a reader never sees a head without its chunks.
  await Promise.all(parts.map((p, i) => kvs.set(`${key}:${i}`, p)));
  const old = await kvs.get<BlobHead>(key);
  await kvs.set<BlobHead>(key, { chunks: parts.length, bytes: json.length });
  if (old) await Promise.all(Array.from({ length: Math.max(0, old.chunks - parts.length) }, (_, i) => kvs.delete(`${key}:${parts.length + i}`)));
  return json.length;
}

export async function getBlob<T>(key: string): Promise<T | undefined> {
  const head = await kvs.get<BlobHead>(key);
  if (!head) return undefined;
  const parts = await Promise.all(Array.from({ length: head.chunks }, (_, i) => kvs.get<string>(`${key}:${i}`)));
  if (parts.some((p) => typeof p !== 'string')) throw new Error(`Stored data for ${key} is incomplete.`);
  return JSON.parse(gunzipSync(Buffer.from(parts.join(''), 'base64')).toString('utf8')) as T;
}

const contextKey = (id: string) => `handoff-ctx:${id}`;
const packKey = (id: string) => `handoff-pack:${id}`;

export const putContext = (id: string, ctx: GatheredContext) => putBlob(contextKey(id), ctx);
export const getContext = (id: string) => getBlob<GatheredContext>(contextKey(id));
export const putPack = (id: string, pack: Pack) => putBlob(packKey(id), pack);
export const getPack = (id: string) => getBlob<Pack>(packKey(id));

/** The run of a reviewed handoff (Phase 6) and its audit log. Both can grow with the pack: blobs. */
const execKey = (id: string) => `handoff-exec:${id}`;
const auditKey = (id: string) => `handoff-audit:${id}`;
export const putExecution = (id: string, exec: Execution) => putBlob(execKey(id), exec);
export const getExecution = (id: string) => getBlob<Execution>(execKey(id));
export const getAudit = async (id: string): Promise<AuditEntry[]> => (await getBlob<AuditEntry[]>(auditKey(id))) ?? [];
export async function appendAudit(id: string, entries: readonly AuditEntry[]): Promise<void> {
  if (!entries.length) return;
  await putBlob(auditKey(id), [...(await getAudit(id)), ...entries]);
}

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
export const putReview = (id: string, review: Review) => kvs.set(reviewKey(id), review);
