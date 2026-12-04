// Google, through the Gemini API's generateContent with Grounding with Google
// Search.
// https://ai.google.dev/gemini-api/docs/google-search
// https://ai.google.dev/api/generate-content

import * as z from 'zod';
import {
  EngineError,
  type EngineAdapter,
  type EngineAnswer,
} from '../contracts/engine.ts';
import { postJson, uniqueCitations, type Fetch } from './http.ts';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/** Finish reasons that mean the answer was withheld, not cut short. */
const BLOCKED = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
  'LANGUAGE',
]);

// Only the fields the adapter reads. Everything else is kept in `raw`.
const ResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(
                z.looseObject({
                  text: z.string().optional(),
                  thought: z.boolean().optional(),
                }),
              )
              .default([]),
          })
          .optional(),
        finishReason: z.string().optional(),
        groundingMetadata: z
          .object({
            webSearchQueries: z.array(z.string()).optional(),
            groundingChunks: z
              .array(
                z.looseObject({
                  web: z
                    .object({
                      uri: z.string().optional(),
                      title: z.string().optional(),
                    })
                    .optional(),
                }),
              )
              .optional(),
          })
          .optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  usageMetadata: z.object({
    promptTokenCount: z.number().default(0),
    candidatesTokenCount: z.number().default(0),
    thoughtsTokenCount: z.number().default(0),
    toolUsePromptTokenCount: z.number().default(0),
  }),
  modelVersion: z.string(),
  responseId: z.string().optional(),
});

export function createGoogleAdapter(opts: {
  apiKey: string;
  model: string;
  fetch?: Fetch;
}): EngineAdapter {
  const url = `${BASE}/${encodeURIComponent(opts.model)}:generateContent`;

  return {
    id: 'google',
    async ask(prompt, { signal }): Promise<EngineAnswer> {
      const { body } = await postJson('Gemini', url, {
        headers: { 'x-goog-api-key': opts.apiKey },
        body: {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          tools: [{ google_search: {} }],
        },
        signal,
        fetch: opts.fetch,
      });

      const parsed = ResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new EngineError(
          'permanent',
          `Gemini response has an unexpected shape: ${z.prettifyError(parsed.error)}`,
        );
      }
      const response = parsed.data;
      const blockReason = response.promptFeedback?.blockReason;
      if (blockReason) {
        throw new EngineError(
          'permanent',
          `Gemini blocked the prompt (${blockReason})`,
        );
      }
      const candidate = response.candidates?.[0];
      if (candidate?.finishReason && BLOCKED.has(candidate.finishReason)) {
        throw new EngineError(
          'permanent',
          `Gemini withheld the answer (${candidate.finishReason})`,
        );
      }

      // Thought summaries are not part of the answer.
      const text = (candidate?.content?.parts ?? [])
        .filter((part) => !part.thought)
        .map((part) => part.text ?? '')
        .join('');
      if (text.trim() === '') {
        throw new EngineError('permanent', 'Gemini returned no answer text');
      }

      // Each `uri` is a Google redirect link, and `title` is the source's
      // domain. Both are kept; the parser reads the domain from the title.
      const grounding = candidate?.groundingMetadata;
      const citations = (grounding?.groundingChunks ?? []).flatMap((chunk) =>
        chunk.web?.uri
          ? [
              {
                url: chunk.web.uri,
                ...(chunk.web.title ? { title: chunk.web.title } : {}),
              },
            ]
          : [],
      );

      // Google bills each search query the model runs, but the response does
      // not report the billed count. The queries it lists are the estimate.
      const usage = response.usageMetadata;
      return {
        text,
        citations: uniqueCitations(citations),
        model: response.modelVersion,
        requestId: response.responseId,
        usage: {
          // Tool-use prompt tokens are the search results, billed as input.
          inputTokens: usage.promptTokenCount + usage.toolUsePromptTokenCount,
          // Thinking tokens are billed as output.
          outputTokens: usage.candidatesTokenCount + usage.thoughtsTokenCount,
          searchCalls: grounding?.webSearchQueries?.length ?? 0,
        },
        raw: body,
      };
    },
  };
}
