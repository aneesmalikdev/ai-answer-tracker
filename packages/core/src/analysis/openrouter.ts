// The model stage through OpenRouter's chat completions, with the reply held
// to a JSON Schema.
// https://openrouter.ai/docs/api_reference/overview
// https://openrouter.ai/docs/guides/features/structured-outputs
// https://openrouter.ai/docs/api_reference/errors-and-debugging
// Checked on 10 December 2026.
//
// OpenRouter passes a request on to one of several providers. Two things
// follow from that:
// - `provider.require_parameters` makes it choose only a provider that
//   supports `response_format`. Without it the schema is a wish that a
//   provider may ignore.
// - A failure can arrive inside an HTTP 200, as an `error` at the top of the
//   body or on the choice, so both are checked.

import * as z from 'zod';
import type { AnalyserReply, AnswerAnalyser } from '../contracts/analysis.ts';
import { EngineError } from '../contracts/engine.ts';
import { errorFromStatus, postJson, type Fetch } from '../engines/http.ts';
import { parseJsonReply } from './gemini.ts';
import { INSTRUCTIONS, REPLY_JSON_SCHEMA, userMessage } from './prompt.ts';

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

const ErrorSchema = z.looseObject({
  code: z.number().optional(),
  message: z.string().optional(),
});

// Only the fields the adapter reads.
const ResponseSchema = z.object({
  error: ErrorSchema.optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        error: ErrorSchema.optional(),
        message: z.object({ content: z.string().nullish() }).optional(),
      }),
    )
    .optional(),
  usage: z
    .object({
      prompt_tokens: z.number().default(0),
      completion_tokens: z.number().default(0),
      /** "Cost in credits": what the call took from the account's deposit. Stored as US dollars. */
      cost: z.number().optional(),
    })
    .optional(),
  model: z.string().optional(),
});

export function createOpenRouterAnalyser(opts: {
  apiKey: string;
  model: string;
  fetch?: Fetch;
}): AnswerAnalyser {
  return {
    provider: 'openrouter',
    model: opts.model,
    async analyse(input, { signal }): Promise<AnalyserReply> {
      const { body, headers } = await postJson('OpenRouter', ENDPOINT, {
        headers: { authorization: `Bearer ${opts.apiKey}` },
        body: {
          model: opts.model,
          messages: [
            { role: 'system', content: INSTRUCTIONS },
            { role: 'user', content: userMessage(input) },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'answer_reading',
              strict: true,
              schema: REPLY_JSON_SCHEMA,
            },
          },
          provider: { require_parameters: true },
        },
        signal,
        fetch: opts.fetch,
      });

      const parsed = ResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new EngineError(
          'permanent',
          `OpenRouter response has an unexpected shape: ${z.prettifyError(parsed.error)}`,
        );
      }
      const response = parsed.data;
      const choice = response.choices?.[0];
      // An error inside a 200 is classified by its own code, as a status is.
      const failure = response.error ?? choice?.error;
      if (failure) {
        throw errorFromStatus('OpenRouter', failure.code ?? 502, headers, {
          error: { message: failure.message },
        });
      }
      const text = choice?.message?.content ?? '';
      // `length` with no text means reasoning used up the output limit.
      if (choice?.finish_reason !== 'stop' || text.trim() === '') {
        throw new EngineError(
          'retryable',
          `OpenRouter stopped early (${choice?.finish_reason ?? 'no choice'})`,
        );
      }

      return {
        json: parseJsonReply('OpenRouter', text),
        model: response.model ?? opts.model,
        usage: {
          inputTokens: response.usage?.prompt_tokens ?? 0,
          outputTokens: response.usage?.completion_tokens ?? 0,
        },
        ...(response.usage?.cost !== undefined
          ? { costUsd: response.usage.cost }
          : {}),
      };
    },
  };
}
