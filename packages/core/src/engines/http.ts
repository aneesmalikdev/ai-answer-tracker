// The HTTP call every live adapter makes, and the one place that turns HTTP
// and network failures into EngineErrors.
//
// The adapters use `fetch` and not the providers' SDKs. One request per
// answer is all they need, and the SDKs retry on their own, which would hide
// attempts from `call_attempts` and from the budget.

import { EngineError } from '../contracts/engine.ts';

export type Fetch = typeof fetch;

export interface HttpResult {
  status: number;
  headers: Headers;
  body: unknown;
}

/**
 * Error codes that a provider sends with HTTP 429 when the account is out of
 * credit or over a spending limit. Retrying cannot help with these, unlike a
 * rate limit, which clears in seconds.
 */
const OUT_OF_QUOTA_CODES = new Set([
  'insufficient_quota',
  'credit_balance_exhausted',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'api_key_spend_limit_exceeded',
  'organization_usage_limit_exceeded',
  'enforced_spend_limit_reached',
  'quota_exceeded',
]);

/**
 * Provider error messages can quote part of the API key, such as OpenAI's
 * "Incorrect API key provided: sk-...". Error messages are stored and shown
 * on the dashboard, so anything shaped like a key is cut out.
 */
export function redactKeys(text: string): string {
  return text.replace(
    /\b(sk-ant-|sk-|pplx-|AIza)[\w*.-]{4,}/g,
    (_match, prefix: string) => `${prefix}[redacted]`,
  );
}

/** `retry-after-ms`, or `retry-after` in seconds or as an HTTP date. */
export function retryAfterMs(
  headers: Headers,
  now: number = Date.now(),
): number | undefined {
  const ms = Number(headers.get('retry-after-ms'));
  if (headers.has('retry-after-ms') && Number.isFinite(ms) && ms >= 0) {
    return Math.round(ms);
  }
  const value = headers.get('retry-after');
  if (value === null || value.trim() === '') return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0)
    return Math.round(seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/**
 * The provider's error message and code, from the usual `{ error: {...} }`
 * bodies, and Google's retry delay, which it sends in the body
 * (`details[].retryDelay`, such as "12s") rather than in a header.
 */
function describe(body: unknown): {
  message?: string;
  code?: string;
  retryDelayMs?: number;
} {
  if (typeof body !== 'object' || body === null || !('error' in body))
    return {};
  const error = (body as { error: unknown }).error;
  if (typeof error === 'string') return { message: error };
  if (typeof error !== 'object' || error === null) return {};
  const { message, code, type, status, details } = error as Record<
    string,
    unknown
  >;
  const detailCode =
    typeof details === 'object' && details !== null && 'error_code' in details
      ? (details as { error_code: unknown }).error_code
      : undefined;
  const codes = [detailCode, code, type, status].filter(
    (c): c is string => typeof c === 'string',
  );
  const retryDelay = Array.isArray(details)
    ? details
        .map((d) => /^(\d+(?:\.\d+)?)s$/.exec(String(d?.retryDelay ?? '')))
        .find((match) => match !== null)
    : undefined;
  return {
    message: typeof message === 'string' ? message : undefined,
    code: codes.find((c) => OUT_OF_QUOTA_CODES.has(c)) ?? codes[0],
    retryDelayMs: retryDelay
      ? Math.round(Number(retryDelay[1]) * 1000)
      : undefined,
  };
}

/**
 * The EngineError for a response that is not 2xx: 408, 409, 429, and 5xx are
 * retryable, except a 429 that says the account is out of credit. Every
 * other status, such as 400, 401, 403, and 404, is permanent.
 */
export function errorFromStatus(
  provider: string,
  status: number,
  headers: Headers,
  body: unknown,
): EngineError {
  const { message, code, retryDelayMs } = describe(body);
  const text = redactKeys(
    `${provider} returned HTTP ${status}${code ? ` (${code})` : ''}${message ? `: ${message}` : ''}`,
  );
  const outOfQuota = code !== undefined && OUT_OF_QUOTA_CODES.has(code);
  const retryable =
    !outOfQuota &&
    (status === 408 || status === 409 || status === 429 || status >= 500);
  return new EngineError(retryable ? 'retryable' : 'permanent', text, {
    httpStatus: status,
    retryAfterMs: retryable
      ? (retryAfterMs(headers) ?? retryDelayMs)
      : undefined,
  });
}

/**
 * POSTs JSON and resolves with the parsed 2xx body. Rejects with an
 * EngineError: `timeout` when the signal aborted, `retryable` for a network
 * failure or a body that is not JSON, and by status otherwise.
 */
export async function postJson(
  provider: string,
  url: string,
  init: {
    headers: Record<string, string>;
    body: unknown;
    signal: AbortSignal;
    fetch?: Fetch;
  },
): Promise<HttpResult> {
  const doFetch = init.fetch ?? fetch;
  let response: Response;
  let text: string;
  try {
    response = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...init.headers },
      body: JSON.stringify(init.body),
      signal: init.signal,
    });
    text = await response.text();
  } catch (cause) {
    if (init.signal.aborted) {
      throw new EngineError('timeout', `${provider} did not answer in time`, {
        cause,
      });
    }
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new EngineError('retryable', `${provider} network error: ${reason}`, {
      cause,
    });
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (cause) {
    if (!response.ok) body = text.slice(0, 500);
    else {
      throw new EngineError(
        'retryable',
        `${provider} sent a body that is not JSON`,
        { httpStatus: response.status, cause },
      );
    }
  }

  if (!response.ok) {
    throw errorFromStatus(provider, response.status, response.headers, body);
  }
  return { status: response.status, headers: response.headers, body };
}

/** Keeps the first citation of each URL, in the provider's order. */
export function uniqueCitations(
  citations: readonly { url: string; title?: string }[],
): { url: string; title?: string }[] {
  const seen = new Set<string>();
  return citations.filter((citation) => {
    if (seen.has(citation.url)) return false;
    seen.add(citation.url);
    return true;
  });
}
