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

async function putBlob(key: string, value: unknown): Promise<number> {
  const json = JSON.stringify(value);
  const parts = splitChunks(gzipSync(Buffer.from(json, 'utf8')).toString('base64'), CHUNK);
  // Chunks first, then the head, so a reader never sees a head without its chunks.
  await Promise.all(parts.map((p, i) => kvs.set(`${key}:${i}`, p)));
  const old = await kvs.get<BlobHead>(key);
  await kvs.set<BlobHead>(key, { chunks: parts.length, bytes: json.length });
  if (old) await Promise.all(Array.from({ length: Math.max(0, old.chunks - parts.length) }, (_, i) => kvs.delete(`${key}:${parts.length + i}`)));
  return json.length;
}

async function getBlob<T>(key: string): Promise<T | undefined> {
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

/** The reviewer's choices: small (only changes from the defaults), so one plain key. */
const reviewKey = (id: string) => `handoff-review:${id}`;
export const getReview = async (id: string): Promise<Review> => ((await kvs.get<Review>(reviewKey(id))) as Review | undefined) ?? emptyReview();
export const putReview = (id: string, review: Review) => kvs.set(reviewKey(id), review);
