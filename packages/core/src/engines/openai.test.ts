import { describe, expect, it } from 'vitest';
import { createOpenAiAdapter } from './openai.ts';
import { cannedFetch } from './testing.ts';

// Shaped like the Responses API documentation's web search example. The
// values are made up.
const completed = {
  id: 'resp_example',
  object: 'response',
  model: 'model-a-2026-11-01',
  status: 'completed',
  error: null,
  incomplete_details: null,
  output: [
    {
      type: 'web_search_call',
      id: 'ws_1',
      status: 'completed',
      action: { type: 'search', query: 'ai visibility tools' },
    },
    {
      type: 'web_search_call',
      id: 'ws_2',
      status: 'completed',
      action: { type: 'open_page', url: 'https://acme.example/' },
    },
    {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      status: 'completed',
      content: [
        {
          type: 'output_text',
          text: 'Acme and Globex are the usual picks.',
          annotations: [
            {
              type: 'url_citation',
              start_index: 0,
              end_index: 4,
              url: 'https://acme.example/',
              title: 'Acme',
            },
            {
              type: 'url_citation',
              start_index: 9,
              end_index: 15,
              url: 'https://reviews.example/best',
              title: 'Best tools',
            },
            {
              type: 'url_citation',
              start_index: 20,
              end_index: 24,
              url: 'https://acme.example/',
              title: 'Acme',
            },
          ],
        },
      ],
    },
  ],
  usage: {
    input_tokens: 9120,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 412,
    output_tokens_details: { reasoning_tokens: 128 },
    total_tokens: 9532,
  },
  tool_usage: { web_search: { num_requests: 1 } },
};

const ask = (fetch: ReturnType<typeof cannedFetch>['fetch']) =>
  createOpenAiAdapter({ apiKey: 'test-key', model: 'model-a', fetch }).ask(
    'Which tool is best?',
    { signal: new AbortController().signal },
  );

describe('OpenAI adapter', () => {
  it('asks one plain question with web search on', async () => {
    const { fetch, requests } = cannedFetch(200, completed);
    await ask(fetch);

    expect(requests).toEqual([
      {
        url: 'https://api.openai.com/v1/responses',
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
      'x-request-id': 'req_123',
    });

    expect(await ask(fetch)).toEqual({
      text: 'Acme and Globex are the usual picks.',
      citations: [
        { url: 'https://acme.example/', title: 'Acme' },
        { url: 'https://reviews.example/best', title: 'Best tools' },
      ],
      model: 'model-a-2026-11-01',
      requestId: 'req_123',
      usage: { inputTokens: 9120, outputTokens: 412, searchCalls: 1 },
      raw: completed,
    });
  });

  it('counts search actions when tool usage is not reported', async () => {
    const answer = await ask(
      cannedFetch(200, { ...completed, tool_usage: undefined }).fetch,
    );

    expect(answer.usage.searchCalls).toBe(1);
    expect(answer.requestId).toBe('resp_example');
  });

  it('treats a refusal as permanent', async () => {
    const refused = {
      ...completed,
      output: [
        {
          type: 'message',
          content: [{ type: 'refusal', refusal: 'I cannot help with that.' }],
        },
      ],
    };

    await expect(ask(cannedFetch(200, refused).fetch)).rejects.toMatchObject({
      kind: 'permanent',
      message: 'OpenAI refused: I cannot help with that.',
    });
  });

  it('treats an incomplete response as permanent', async () => {
    const incomplete = {
      ...completed,
      status: 'incomplete',
      incomplete_details: { reason: 'content_filter' },
    };

    await expect(ask(cannedFetch(200, incomplete).fetch)).rejects.toMatchObject(
      {
        kind: 'permanent',
        message: 'OpenAI response is incomplete (content_filter)',
      },
    );
  });

  it('treats a body of another shape as permanent', async () => {
    await expect(
      ask(cannedFetch(200, { id: 'x' }).fetch),
    ).rejects.toMatchObject({ kind: 'permanent' });
  });

  it('passes HTTP errors on as EngineErrors', async () => {
    const { fetch } = cannedFetch(401, {
      error: {
        message: 'Incorrect API key provided',
        type: 'invalid_request_error',
        code: 'invalid_api_key',
      },
    });

    await expect(ask(fetch)).rejects.toMatchObject({
      kind: 'permanent',
      httpStatus: 401,
    });
  });
});
