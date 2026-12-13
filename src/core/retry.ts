// Jittered exponential backoff for rate-limited calls only. Pure: no Forge imports.

export interface RetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  /** Cap for our own backoff. A Retry-After longer than this means "give up and report". */
  maxDelayMs: number;
  jitterMin: number;
  jitterMax: number;
}

// Resolvers have a 25 s budget and Rovo actions ~15 s, so backoff stays short.
export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: 3,
  baseDelayMs: 500,
  maxDelayMs: 5000,
  jitterMin: 0.7,
  jitterMax: 1.3,
};

/**
 * Delay before retry number `attempt` (0-based), or null to stop retrying.
 * Never waits less than the server's Retry-After.
 */
export function retryDelayMs(attempt: number, policy: RetryPolicy, random: () => number, retryAfterMs?: number): number | null {
  if (attempt >= policy.maxRetries) return null;
  if (retryAfterMs !== undefined && retryAfterMs > policy.maxDelayMs) return null;
  const exponential = Math.min(policy.baseDelayMs * 2 ** attempt, policy.maxDelayMs);
  const factor = policy.jitterMin + (policy.jitterMax - policy.jitterMin) * random();
  const jittered = Math.round(exponential * factor);
  return Math.max(jittered, retryAfterMs ?? 0);
}
