// The model stage through the Gemini API: generateContent with JSON output
// held to a schema. The same endpoint the Google engine adapter calls; no
// search tool here, because the model only reads the text it is given.
// https://aistudio.google.com/docs/structured-output?generate-content=true
// https://aistudio.google.com/api-reference/generate-content/generate-content
// Checked on 10 December 2026.
//
// Two request fields are left out on purpose:
// - temperature: the docs say current models ignore it and a later release
//   will reject it.
// - thinkingConfig: the lowest level differs by model family, and the
//   Flash-Lite models already default to the lowest.

import * as z from 'zod';
import type { AnalyserReply, AnswerAnalyser } from '../contracts/analysis.ts';
import { EngineError } from '../contracts/engine.ts';
import { postJson, type Fetch } from '../engines/http.ts';
import { INSTRUCTIONS, REPLY_JSON_SCHEMA, userMessage } from './prompt.ts';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

// Only the fields the adapter reads.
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
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  usageMetadata: z.object({
    promptTokenCount: z.number().default(0),
    candidatesTokenCount: z.number().default(0),
    thoughtsTokenCount: z.number().default(0),
  }),
  modelVersion: z.string(),
});

/**
 * Parses the model's text as JSON. Text that is not JSON is a reply another
 * attempt can fix, so the error is retryable.
 */
export function parseJsonReply(provider: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new EngineError('retryable', `${provider} did not send JSON`, {
      cause,
    });
  }
}

export function createGeminiAnalyser(opts: {
  apiKey: string;
  model: string;
  fetch?: Fetch;
}): AnswerAnalyser {
  const url = `${BASE}/${encodeURIComponent(opts.model)}:generateContent`;

  return {
    provider: 'gemini',
    model: opts.model,
    async analyse(input, { signal }): Promise<AnalyserReply> {
      const { body } = await postJson('Gemini', url, {
        headers: { 'x-goog-api-key': opts.apiKey },
        body: {
          system_instruction: { parts: [{ text: INSTRUCTIONS }] },
          contents: [{ role: 'user', parts: [{ text: userMessage(input) }] }],
          generationConfig: {
            responseFormat: {
              text: { mimeType: 'APPLICATION_JSON', schema: REPLY_JSON_SCHEMA },
            },
          },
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
          `Gemini blocked the request (${blockReason})`,
        );
      }
      const candidate = response.candidates?.[0];
      // Anything but STOP means the JSON is missing or cut short.
      if (candidate?.finishReason !== 'STOP') {
        throw new EngineError(
          'retryable',
          `Gemini stopped early (${candidate?.finishReason ?? 'no candidate'})`,
        );
      }
      const text = (candidate.content?.parts ?? [])
        .filter((part) => !part.thought)
        .map((part) => part.text ?? '')
        .join('');

      const usage = response.usageMetadata;
      return {
        json: parseJsonReply('Gemini', text),
        model: response.modelVersion,
        usage: {
          inputTokens: usage.promptTokenCount,
          // Thinking tokens are billed as output.
          outputTokens: usage.candidatesTokenCount + usage.thoughtsTokenCount,
        },
      };
    },
  };
}
