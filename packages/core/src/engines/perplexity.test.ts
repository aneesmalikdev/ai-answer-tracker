import { describe, expect, it } from 'vitest';
import type { Fetch } from './http.ts';
import { createPerplexityAdapter } from './perplexity.ts';
import { brokenFetch, cannedFetch, hangingFetch } from './testing.ts';

// Shaped like the web search tool documentation's example. Values made up.
const completed = {
  id: 'resp_example',
  object: 'response',
  created_at: 1796000000,
  model: 'model-a',
  status: 'completed',
  error: null,
  output: [
    {
      type: 'search_results',
      queries: ['best ai visibility tools'],
      results: [
        {
          id: 1,
          url: 'https://acme.example/',
          title: 'Acme',
          snippet: 'Acme tracks AI answers.',
          date: '2026-11-02',
          source: 'web',
        },
        {
          id: 2,
          url: 'https://reviews.example/tools',
          title: 'Tool reviews',
          snippet: 'Acme and Globex compared.',
          source: 'web',
        },
        {
          id: 3,
          url: 'https://acme.example/',
          title: 'Acme',
          snippet: 'The same page again.',
          source: 'web',
        },
      ],
    },
    {
      type: 'message',
      id: 'msg_1',
      status: 'completed',
      role: 'assistant',
      content: [
        { type: 'output_text', text: 'Acme is the usual pick, ' },
        { type: 'output_text', text: 'with Globex close behind.' },
      ],
    },
  ],
  usage: {
    input_tokens: 2400,
    output_tokens: 350,
    total_tokens: 2750,
    cost: {
      currency: 'USD',
      input_cost: 0.0006,
      output_cost: 0.000875,
      tool_calls_cost: 0.0025,
      total_cost: 0.003975,
    },
    tool_calls_details: { search_web: { invocation: 1 } },
  },
};

const ask = (fetch: Fetch) =>
  createPerplexityAdapter({ apiKey: 'test-key', model: 'model-a', fetch }).ask(
    'Which tool is best?',
    { signal: new AbortController().signal },
  );

describe('Perplexity adapter', () => {
  it('asks one plain question with web search on', async () => {
    const { fetch, requests } = cannedFetch(200, completed);
    await ask(fetch);

    expect(requests).toEqual([
      {
        url: 'https://api.perplexity.ai/v1/agent',
        method: 'POST',
        headers: {
          authorization: 'Bearer test-key',
          'content-type': 'application/json',
        },
        body: {
          model: 'model-a',
          input: 'Which tool is best?',
          tools: [{ type: 'web_search' }],
          store: false,
        },
      },
    ]);
  });

  it('reads the answer, its sources, the model, and the usage', async () => {
    const { fetch } = cannedFetch(200, completed, {
      'x-request-id': 'req_abc',
    });

    expect(await ask(fetch)).toEqual({
      text: 'Acme is the usual pick, with Globex close behind.',
      citations: [
        { url: 'https://acme.example/', title: 'Acme' },
        { url: 'https://reviews.example/tools', title: 'Tool reviews' },
      ],
      model: 'model-a',
      requestId: 'req_abc',
      usage: { inputTokens: 2400, outputTokens: 350, searchCalls: 1 },
      raw: completed,
    });
  });

  it('keeps only the cited sources when the answer marks them', async () => {
    const annotated = {
      ...completed,
      output: [
        completed.output[0],
        {
          type: 'message',
          role: 'assistant',
          content: [
            {
              type: 'output_text',
              text: 'Tool reviews compare Acme and Globex.',
              annotations: [
                {
                  type: 'url_citation',
                  url: 'https://reviews.example/tools',
                  title: 'Tool reviews',
                  start_index: 0,
                  end_index: 12,
                },
              ],
            },
          ],
        },
      ],
    };

    expect((await ask(cannedFetch(200, annotated).fetch)).citations).toEqual([
      { url: 'https://reviews.example/tools', title: 'Tool reviews' },
    ]);
  });

  it('counts search results items when the usage has no search count', async () => {
    const uncounted = {
      ...completed,
      output: [completed.output[0], completed.output[0], completed.output[1]],
      usage: { input_tokens: 2400, output_tokens: 350, total_tokens: 2750 },
    };

    expect((await ask(cannedFetch(200, uncounted).fetch)).usage).toEqual({
      inputTokens: 2400,
      outputTokens: 350,
      searchCalls: 2,
    });
  });

  it('answers without sources when the model did not search', async () => {
    const unsearched = {
      ...completed,
      output: [completed.output[1]],
      usage: { input_tokens: 20, output_tokens: 350, total_tokens: 370 },
    };

    expect(await ask(cannedFetch(200, unsearched).fetch)).toMatchObject({
      citations: [],
      usage: { searchCalls: 0 },
      requestId: 'resp_example',
    });
  });

  it.each([
    [
      { ...completed, status: 'failed', error: { message: 'Model error' } },
      'Perplexity response is failed (Model error)',
    ],
    [
      { ...completed, status: 'incomplete' },
      'Perplexity response is incomplete',
    ],
    [
      { ...completed, output: [completed.output[0]] },
      'Perplexity returned no answer text',
    ],
  ])(
    'treats an unfinished or empty answer as permanent',
    async (body, message) => {
      await expect(ask(cannedFetch(200, body).fetch)).rejects.toMatchObject({
        kind: 'permanent',
        message,
      });
    },
  );

  it('treats a rate limit as retryable and reads Retry-After', async () => {
    const { fetch } = cannedFetch(
      429,
      { error: { message: 'Rate limit exceeded', type: 'rate_limit' } },
      { 'retry-after': '7' },
    );

    await expect(ask(fetch)).rejects.toMatchObject({
      kind: 'retryable',
      httpStatus: 429,
      retryAfterMs: 7000,
      message: 'Perplexity returned HTTP 429 (rate_limit): Rate limit exceeded',
    });
  });

  it('treats an account out of credit as permanent', async () => {
    const { fetch } = cannedFetch(402, {
      error: { message: 'Payment Required' },
    });

    await expect(ask(fetch)).rejects.toMatchObject({
      kind: 'permanent',
      httpStatus: 402,
    });
  });

  it('turns network failures and aborts into retryable errors and timeouts', async () => {
    await expect(ask(brokenFetch)).rejects.toMatchObject({ kind: 'retryable' });
    await expect(
      createPerplexityAdapter({
        apiKey: 'k',
        model: 'm',
        fetch: hangingFetch,
      }).ask('Q?', { signal: AbortSignal.timeout(20) }),
    ).rejects.toMatchObject({ kind: 'timeout' });
  });
});
