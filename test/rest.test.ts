import { describe, expect, it } from 'vitest';
import { sendWithRetry } from '../src/core/rest';

const reply = (status: number, retryAfter?: string) => ({ status, headers: { get: (n: string) => (n === 'retry-after' ? (retryAfter ?? null) : null) } });

function replies(...list: ReturnType<typeof reply>[]) {
  const waits: number[] = [];
  let sent = 0;
  const run = () => sendWithRetry(async () => list[Math.min(sent++, list.length - 1)], { sleep: async (ms) => void waits.push(ms), random: () => 0.5 });
  return { run, waits, sent: () => sent };
}

describe('sendWithRetry', () => {
  it('sends again after a 429, then returns the answer', async () => {
    const r = replies(reply(429), reply(200));
    expect((await r.run()).status).toBe(200);
    expect(r.sent()).toBe(2);
    expect(r.waits).toHaveLength(1);
  });

  it('waits at least as long as Retry-After says', async () => {
    const r = replies(reply(429, '3'), reply(200));
    await r.run();
    expect(r.waits[0]).toBeGreaterThanOrEqual(3000);
  });

  it('gives up at once when Retry-After is longer than a resolver can wait', async () => {
    const r = replies(reply(429, '60'), reply(200));
    expect((await r.run()).status).toBe(429);
    expect(r.sent()).toBe(1);
  });

  it('stops after two retries', async () => {
    const r = replies(reply(429));
    expect((await r.run()).status).toBe(429);
    expect(r.sent()).toBe(3);
  });

  it('never repeats a request that failed any other way', async () => {
    for (const status of [400, 403, 404, 409, 500, 503]) {
      const r = replies(reply(status), reply(200));
      expect((await r.run()).status).toBe(status);
      expect(r.sent()).toBe(1);
    }
  });
});
