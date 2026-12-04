// Helpers for the adapter tests: a `fetch` that records the request and
// answers with a canned response. Not exported from the package.

import type { Fetch } from './http.ts';

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A fetch that answers every call with `status`, `body`, and `headers`. */
export function cannedFetch(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): { fetch: Fetch; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const fetch: Fetch = async (input, init) => {
    requests.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)),
    });
    return typeof body === 'string'
      ? new Response(body, { status, headers })
      : Response.json(body, { status, headers });
  };
  return { fetch, requests };
}

/** A fetch that fails as the network does. */
export const brokenFetch: Fetch = () =>
  Promise.reject(new TypeError('fetch failed'));

/** A fetch that never answers, until its signal aborts. */
export const hangingFetch: Fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () =>
      reject(init.signal?.reason ?? new Error('aborted')),
    );
  });
