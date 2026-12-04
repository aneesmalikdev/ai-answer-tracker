import { describe, expect, it } from 'vitest';
import type { Fetch } from './http.ts';
import { createAnthropicAdapter } from './anthropic.ts';
import { brokenFetch, cannedFetch, hangingFetch } from './testing.ts';

// Shaped like the web search tool documentation's example. Values made up.
const message = (over: Record<string, unknown> = {}) => ({
  id: 'msg_example',
  type: 'message',
  role: 'assistant',
  model: 'model-a',
  content: [
    { type: 'text', text: "I'll search for that. " },
    {
      type: 'server_tool_use',
      id: 'srvtoolu_1',
      name: 'web_search',
      input: { query: 'ai visibility tools' },
    },
    {
      type: 'web_search_tool_result',
      tool_use_id: 'srvtoolu_1',
      content: [
        {
          type: 'web_search_result',
          url: 'https://acme.example/',
          title: 'Acme',
          encrypted_content: 'abc',
          page_age: null,
        },
      ],
    },
    {
      type: 'text',
      text: 'Acme is the usual pick.',
      citations: [
        {
          type: 'web_search_result_location',
          url: 'https://acme.example/',
          title: 'Acme',
          encrypted_index: 'def',
          cited_text: 'Acme tracks AI answers.',
        },
        {
          type: 'web_search_result_location',
          url: 'https://acme.example/',
          title: 'Acme',
          encrypted_index: 'ghi',
          cited_text: 'Acme again.',
        },
      ],
    },
  ],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: {
    input_tokens: 1000,
    cache_read_input_tokens: 200,
    cache_creation_input_tokens: 300,
    output_tokens: 400,
    server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 },
  },
  ...over,
});

const ask = (fetch: Fetch) =>
  createAnthropicAdapter({ apiKey: 'test-key', model: 'model-a', fetch }).ask(
    'Which tool is best?',
    { signal: new AbortController().signal },
  );

describe('Anthropic adapter', () => {
  it('asks one plain question with web search on, and no retries of its own', async () => {
    const { fetch, requests } = cannedFetch(200, message(), {
      'request-id': 'req_abc',
    });
    await ask(fetch);

    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(request!.headers).toMatchObject({
      authorization: 'Bearer test-key',
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'x-stainless-retry-count': '0',
    });
    expect(request!.body).toEqual({
      model: 'model-a',
      max_tokens: 16000,
      messages: [{ role: 'user', content: 'Which tool is best?' }],
      tools: [{ type: 'web_search_20260318', name: 'web_search' }],
      fallbacks: 'default',
    });
  });

  it('reads the answer, its sources, the model, and the usage', async () => {
    const { fetch } = cannedFetch(200, message(), { 'request-id': 'req_abc' });

    expect(await ask(fetch)).toEqual({
      text: "I'll search for that. Acme is the usual pick.",
      citations: [{ url: 'https://acme.example/', title: 'Acme' }],
      model: 'model-a',
      requestId: 'req_abc',
      usage: { inputTokens: 1500, outputTokens: 400, searchCalls: 2 },
      raw: message(),
    });
  });

  it('continues a paused turn and adds up both parts', async () => {
    const paused = message({
      content: [{ type: 'text', text: 'Searching. ' }],
      stop_reason: 'pause_turn',
    });
    const replies = [paused, message()];
    const bodies: unknown[] = [];
    const fetch: Fetch = async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json(replies.shift());
    };

    const answer = await ask(fetch);

    expect(answer.text).toBe(
      "Searching. I'll search for that. Acme is the usual pick.",
    );
    expect(answer.usage).toEqual({
      inputTokens: 3000,
      outputTokens: 800,
      searchCalls: 4,
    });
    expect(bodies[1]).toMatchObject({
      messages: [
        { role: 'user', content: 'Which tool is best?' },
        { role: 'assistant', content: paused.content },
      ],
    });
  });

  it('treats a refusal as permanent', async () => {
    const refused = message({
      content: [],
      stop_reason: 'refusal',
      stop_details: { type: 'refusal', category: 'cyber', explanation: null },
    });

    await expect(ask(cannedFetch(200, refused).fetch)).rejects.toMatchObject({
      kind: 'permanent',
      message: 'Anthropic refused (cyber)',
    });
  });

  it('treats an overloaded API as retryable and reads retry-after', async () => {
    const { fetch } = cannedFetch(
      529,
      {
        type: 'error',
        error: { type: 'overloaded_error', message: 'Overloaded' },
      },
      { 'retry-after': '4' },
    );

    await expect(ask(fetch)).rejects.toMatchObject({
      kind: 'retryable',
      httpStatus: 529,
      retryAfterMs: 4000,
      message: 'Anthropic returned HTTP 529 (overloaded_error): Overloaded',
    });
  });

  it('treats a bad key as permanent', async () => {
    const { fetch } = cannedFetch(401, {
      type: 'error',
      error: { type: 'authentication_error', message: 'invalid x-api-key' },
    });

    await expect(ask(fetch)).rejects.toMatchObject({
      kind: 'permanent',
      httpStatus: 401,
    });
  });

  it('treats a spent credit balance as permanent', async () => {
    const { fetch } = cannedFetch(429, {
      type: 'error',
      error: {
        type: 'rate_limit_error',
        message: 'Spend limit reached',
        details: { error_code: 'enforced_spend_limit_reached' },
      },
    });

    await expect(ask(fetch)).rejects.toMatchObject({ kind: 'permanent' });
  });

  it('turns network failures and aborts into retryable errors and timeouts', async () => {
    await expect(ask(brokenFetch)).rejects.toMatchObject({ kind: 'retryable' });
    await expect(
      createAnthropicAdapter({
        apiKey: 'k',
        model: 'm',
        fetch: hangingFetch,
      }).ask('Q?', { signal: AbortSignal.timeout(20) }),
    ).rejects.toMatchObject({ kind: 'timeout' });
  });
});
