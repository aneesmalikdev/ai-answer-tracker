import { describe, expect, it } from 'vitest';
import {
  errorFromStatus,
  postJson,
  redactKeys,
  retryAfterMs,
  uniqueCitations,
} from './http.ts';
import { brokenFetch, cannedFetch, hangingFetch } from './testing.ts';

const post = (
  fetch: Parameters<typeof postJson>[2]['fetch'],
  signal = new AbortController().signal,
) =>
  postJson('Provider', 'https://api.example/v1/ask', {
    headers: { authorization: 'Bearer test-key' },
    body: { q: 1 },
    signal,
    fetch,
  });

describe('postJson', () => {
  it('sends JSON and returns the parsed body', async () => {
    const { fetch, requests } = cannedFetch(200, { ok: true });

    const result = await post(fetch);

    expect(result.body).toEqual({ ok: true });
    expect(requests).toEqual([
      {
        url: 'https://api.example/v1/ask',
        method: 'POST',
        headers: {
          authorization: 'Bearer test-key',
          'content-type': 'application/json',
        },
        body: { q: 1 },
      },
    ]);
  });

  it('turns a network failure into a retryable error', async () => {
    await expect(post(brokenFetch)).rejects.toMatchObject({
      kind: 'retryable',
      message: 'Provider network error: fetch failed',
    });
  });

  it('turns an abort into a timeout', async () => {
    await expect(
      post(hangingFetch, AbortSignal.timeout(10)),
    ).rejects.toMatchObject({
      kind: 'timeout',
    });
  });

  it('treats a 2xx body that is not JSON as retryable', async () => {
    await expect(post(cannedFetch(200, '<html>').fetch)).rejects.toMatchObject({
      kind: 'retryable',
      httpStatus: 200,
    });
  });

  it('turns an error status into an error with the provider message', async () => {
    const { fetch } = cannedFetch(
      429,
      { error: { message: 'Slow down', type: 'rate_limit_error' } },
      { 'retry-after': '3' },
    );

    await expect(post(fetch)).rejects.toMatchObject({
      kind: 'retryable',
      httpStatus: 429,
      retryAfterMs: 3000,
      message: 'Provider returned HTTP 429 (rate_limit_error): Slow down',
    });
  });

  it('keeps an error body that is not JSON', async () => {
    await expect(
      post(cannedFetch(502, 'Bad gateway').fetch),
    ).rejects.toMatchObject({
      kind: 'retryable',
      httpStatus: 502,
    });
  });
});

describe('errorFromStatus', () => {
  const none = new Headers();

  it.each([
    [400, 'permanent'],
    [401, 'permanent'],
    [403, 'permanent'],
    [404, 'permanent'],
    [408, 'retryable'],
    [409, 'retryable'],
    [429, 'retryable'],
    [500, 'retryable'],
    [503, 'retryable'],
    [529, 'retryable'],
  ])('treats HTTP %i as %s', (status, kind) => {
    expect(errorFromStatus('P', status, none, {}).kind).toBe(kind);
  });

  it.each([
    { error: { code: 'insufficient_quota', message: 'x' } },
    {
      error: {
        type: 'rate_limit_error',
        details: { error_code: 'enforced_spend_limit_reached' },
      },
    },
    { error: { code: 'quota_exceeded', message: 'x' } },
  ])('treats a 429 for an exhausted quota as permanent: %j', (body) => {
    expect(errorFromStatus('P', 429, none, body).kind).toBe('permanent');
  });
});

describe('redactKeys', () => {
  it('cuts out anything shaped like an API key', () => {
    expect(
      redactKeys(
        'Incorrect API key provided: sk-proj-abc1****wxyz. Also sk-ant-api03-xyz123 and AIzaSyD-example_key and pplx-1234abcd.',
      ),
    ).toBe(
      'Incorrect API key provided: sk-[redacted] Also sk-ant-[redacted] and AIza[redacted] and pplx-[redacted]',
    );
  });

  it('is applied to error messages', () => {
    const error = errorFromStatus('P', 401, new Headers(), {
      error: { message: 'Incorrect API key provided: sk-proj-abcd1234' },
    });
    expect(error.message).toBe(
      'P returned HTTP 401: Incorrect API key provided: sk-[redacted]',
    );
  });
});

describe("Google's retry delay", () => {
  it('is read from the error details when there is no header', () => {
    const error = errorFromStatus('Gemini', 429, new Headers(), {
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded for requests per minute.',
        details: [
          { '@type': 'type.googleapis.com/google.rpc.QuotaFailure' },
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '12.5s',
          },
        ],
      },
    });

    expect(error).toMatchObject({
      kind: 'retryable',
      retryAfterMs: 12_500,
      message:
        'Gemini returned HTTP 429 (RESOURCE_EXHAUSTED): Quota exceeded for requests per minute.',
    });
  });
});

describe('retryAfterMs', () => {
  it('reads seconds, milliseconds, and dates', () => {
    expect(retryAfterMs(new Headers({ 'retry-after': '2' }))).toBe(2000);
    expect(retryAfterMs(new Headers({ 'retry-after-ms': '150' }))).toBe(150);
    expect(
      retryAfterMs(
        new Headers({ 'retry-after': 'Thu, 03 Dec 2026 10:00:05 GMT' }),
        Date.parse('2026-12-03T10:00:00Z'),
      ),
    ).toBe(5000);
    expect(retryAfterMs(new Headers())).toBeUndefined();
    expect(
      retryAfterMs(new Headers({ 'retry-after': 'soon' })),
    ).toBeUndefined();
  });
});

describe('uniqueCitations', () => {
  it('keeps the first citation of each URL', () => {
    expect(
      uniqueCitations([
        { url: 'https://a.example/', title: 'A' },
        { url: 'https://b.example/' },
        { url: 'https://a.example/', title: 'A again' },
      ]),
    ).toEqual([
      { url: 'https://a.example/', title: 'A' },
      { url: 'https://b.example/' },
    ]);
  });
});
