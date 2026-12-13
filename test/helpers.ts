import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RawGraphResponse } from '../src/core/graphResponse';

export const fixture = <T = unknown>(name: string): T => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8')) as T;

export const twgFixture = (name: string): RawGraphResponse => {
  const f = fixture<RawGraphResponse & { _note?: string }>(join('twg', name));
  return { status: f.status, requestId: f.requestId, retryAfter: f.retryAfter, body: f.body };
};

/** A fake page fetcher that replays responses in order and records the requests it got. */
export function replay(responses: RawGraphResponse[]) {
  const calls: Array<{ first: number; after: string | null }> = [];
  let i = 0;
  const fetchPage = async (req: { first: number; after: string | null }) => {
    calls.push(req);
    const res = responses[Math.min(i, responses.length - 1)];
    i++;
    return res;
  };
  return { fetchPage, calls };
}

export const rateLimited = (retryAfter?: string): RawGraphResponse => ({
  status: 429,
  requestId: 'req-429',
  retryAfter: retryAfter ?? null,
  body: { errors: [{ message: 'Too Many Requests' }] },
});
