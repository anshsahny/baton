import { describe, expect, it } from 'vitest';
import { classifyGraphResponse, isRateLimitError, parseRetryAfter } from '../src/core/graphResponse';
import { twgFixture } from './helpers';

describe('classifyGraphResponse', () => {
  it('accepts HTTP 200 with data and no errors', () => {
    const r = classifyGraphResponse(twgFixture('assigned-page1.json'));
    expect(r.kind).toBe('ok');
  });

  it('treats a bad operation name (HTTP 200, data null) as an error, not success', () => {
    const r = classifyGraphResponse(twgFixture('error-operation-name.json'));
    expect(r.kind).toBe('error');
    if (r.kind !== 'error') return;
    expect(r.errors[0].classification).toBe('DataFetchingException');
    expect(r.errors[0].message).toMatch(/operation name/);
    expect(r.hasPartialData).toBe(false);
  });

  it('treats data plus errors as an error (success needs data AND no errors)', () => {
    const r = classifyGraphResponse({ status: 200, body: { data: { x: 1 }, errors: [{ message: 'FieldsConflict on status' }] } });
    expect(r).toMatchObject({ kind: 'error', hasPartialData: true });
  });

  it('does not retry an unknown DataFetchingException', () => {
    const r = classifyGraphResponse(twgFixture('error-first-too-large.json'));
    expect(r.kind).toBe('error');
  });

  it('flags HTTP 429 as rate limited and reads Retry-After', () => {
    const r = classifyGraphResponse({ status: 429, retryAfter: '2', body: {} });
    expect(r).toMatchObject({ kind: 'rate-limited', retryAfterMs: 2000 });
  });

  it('flags a rate-limit error inside an HTTP 200 body', () => {
    const r = classifyGraphResponse({ status: 200, body: { data: null, errors: [{ message: 'x', extensions: { classification: 'RateLimitExceeded' } }] } });
    expect(r.kind).toBe('rate-limited');
  });

  it('flags 503 only when the server sends Retry-After', () => {
    expect(classifyGraphResponse({ status: 503, retryAfter: '1', body: {} }).kind).toBe('rate-limited');
    expect(classifyGraphResponse({ status: 503, body: {} }).kind).toBe('error');
  });

  it('reports non-JSON bodies as errors', () => {
    const r = classifyGraphResponse({ status: 502, body: '<html>Bad gateway</html>' });
    expect(r.kind).toBe('error');
    if (r.kind === 'error') expect(r.errors[0].message).toMatch(/502/);
  });
});

describe('rate-limit matching', () => {
  it('matches codes and messages, case-insensitively', () => {
    expect(isRateLimitError({ message: 'x', code: 'TOO_MANY_REQUESTS' })).toBe(true);
    expect(isRateLimitError({ message: 'Rate limit exceeded' })).toBe(true);
    expect(isRateLimitError({ message: 'request throttled' })).toBe(true);
    expect(isRateLimitError({ message: 'The argument must not exceed 25', classification: 'DataFetchingException' })).toBe(false);
  });

  it('parses Retry-After seconds and HTTP dates', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter('Wed, 21 Oct 2026 07:28:05 GMT', Date.parse('Wed, 21 Oct 2026 07:28:00 GMT'))).toBe(5000);
    expect(parseRetryAfter('soon')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });
});

describe('edgeScopedErrors', () => {
  it('returns the dropped edges only when every error is about a single unavailable item', async () => {
    const { edgeScopedErrors } = await import('../src/core/graphResponse');
    const at = (...path: Array<string | number>) => ({ message: '', path });
    const loader = { message: '', path: ['jira_issuesByIds'], classification: 'DataFetchingException', code: 'ISSUE_UNAVAILABLE', statusCode: 404 };
    expect(edgeScopedErrors([loader, at('f', 'edges', 3, 'node'), at('f', 'edges', 1, 'node')], 'f')).toEqual([1, 3]);
    expect(edgeScopedErrors([{ ...loader, code: undefined, statusCode: 403 }, at('f', 'edges', 0, 'node')], 'f')).toEqual([0]);
    expect(edgeScopedErrors([loader], 'f')).toBeNull();
    expect(edgeScopedErrors([{ ...loader, statusCode: 500, code: 'INTERNAL' }, at('f', 'edges', 0, 'node')], 'f')).toBeNull();
    expect(edgeScopedErrors([{ ...loader, classification: 'ValidationError' }, at('f', 'edges', 0, 'node')], 'f')).toBeNull();
    expect(edgeScopedErrors([at('f', 'edges', 3, 'node'), at('f', 'pageInfo')], 'f')).toBeNull();
    expect(edgeScopedErrors([{ message: 'x' }], 'f')).toBeNull();
    expect(edgeScopedErrors([{ message: 'Too many requests', path: ['f', 'edges', 0] }], 'f')).toBeNull();
    expect(edgeScopedErrors([], 'f')).toBeNull();
  });
});
