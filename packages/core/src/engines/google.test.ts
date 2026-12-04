import { describe, expect, it } from 'vitest';
import { createGoogleAdapter } from './google.ts';
import type { Fetch } from './http.ts';
import { cannedFetch } from './testing.ts';

// Shaped like the grounding documentation's example: each source `uri` is a
// Google redirect and `title` is the domain. Values made up.
const grounded = {
  candidates: [
    {
      content: {
        role: 'model',
        parts: [
          { text: 'Acme is the usual pick, ' },
          { text: 'with Globex close behind.' },
        ],
      },
      finishReason: 'STOP',
      groundingMetadata: {
        webSearchQueries: ['best ai visibility tools', 'acme vs globex'],
        searchEntryPoint: { renderedContent: '<div></div>' },
        groundingChunks: [
          {
            web: {
              uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AAA',
              title: 'acme.example',
            },
          },
          {
            web: {
              uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/BBB',
              title: 'reviews.example',
            },
          },
        ],
        groundingSupports: [],
      },
    },
  ],
  usageMetadata: {
    promptTokenCount: 12,
    candidatesTokenCount: 300,
    thoughtsTokenCount: 200,
    toolUsePromptTokenCount: 4000,
    totalTokenCount: 4512,
  },
  modelVersion: 'model-a-001',
  responseId: 'resp-xyz',
};

const ask = (fetch: Fetch) =>
  createGoogleAdapter({ apiKey: 'test-key', model: 'model-a', fetch }).ask(
    'Which tool is best?',
    { signal: new AbortController().signal },
  );

describe('Gemini adapter', () => {
  it('asks one plain question with Google Search grounding on', async () => {
    const { fetch, requests } = cannedFetch(200, grounded);
    await ask(fetch);

    expect(requests).toEqual([
      {
        url: 'https://generativelanguage.googleapis.com/v1beta/models/model-a:generateContent',
        method: 'POST',
        headers: {
          'x-goog-api-key': 'test-key',
          'content-type': 'application/json',
        },
        body: {
          contents: [
            { role: 'user', parts: [{ text: 'Which tool is best?' }] },
          ],
          tools: [{ google_search: {} }],
        },
      },
    ]);
  });

  it('reads the answer, its sources, the model, and the usage', async () => {
    expect(await ask(cannedFetch(200, grounded).fetch)).toEqual({
      text: 'Acme is the usual pick, with Globex close behind.',
      citations: [
        {
          url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AAA',
          title: 'acme.example',
        },
        {
          url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/BBB',
          title: 'reviews.example',
        },
      ],
      model: 'model-a-001',
      requestId: 'resp-xyz',
      usage: { inputTokens: 4012, outputTokens: 500, searchCalls: 2 },
      raw: grounded,
    });
  });

  it('leaves thought summaries out of the answer', async () => {
    const withThought = {
      ...grounded,
      candidates: [
        {
          ...grounded.candidates[0],
          content: {
            parts: [
              { text: 'Planning the search.', thought: true },
              { text: 'Acme.' },
            ],
          },
        },
      ],
    };

    expect((await ask(cannedFetch(200, withThought).fetch)).text).toBe('Acme.');
  });

  it('answers without sources when the model did not search', async () => {
    const ungrounded = {
      ...grounded,
      candidates: [
        { content: { parts: [{ text: 'Acme.' }] }, finishReason: 'STOP' },
      ],
    };

    expect(await ask(cannedFetch(200, ungrounded).fetch)).toMatchObject({
      citations: [],
      usage: { searchCalls: 0 },
    });
  });

  it.each([
    [
      {
        ...grounded,
        candidates: [],
        promptFeedback: { blockReason: 'SAFETY' },
      },
      'Gemini blocked the prompt (SAFETY)',
    ],
    [
      {
        ...grounded,
        candidates: [{ content: { parts: [] }, finishReason: 'RECITATION' }],
      },
      'Gemini withheld the answer (RECITATION)',
    ],
  ])('treats a blocked answer as permanent', async (body, message) => {
    await expect(ask(cannedFetch(200, body).fetch)).rejects.toMatchObject({
      kind: 'permanent',
      message,
    });
  });

  it('treats an unavailable model as retryable', async () => {
    const { fetch } = cannedFetch(503, {
      error: {
        code: 503,
        message: 'The model is overloaded.',
        status: 'UNAVAILABLE',
      },
    });

    await expect(ask(fetch)).rejects.toMatchObject({
      kind: 'retryable',
      httpStatus: 503,
      message:
        'Gemini returned HTTP 503 (UNAVAILABLE): The model is overloaded.',
    });
  });
});
