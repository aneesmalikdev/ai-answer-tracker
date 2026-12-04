// Anthropic, through the Messages API with the server-side web search tool.
// https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool
//
// This adapter uses Anthropic's SDK, as Anthropic's API guide asks for
// TypeScript projects, with its own retries switched off: the collector
// makes and records every attempt.

import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaMessage,
  BetaMessageParam,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import {
  EngineError,
  type EngineAdapter,
  type EngineAnswer,
  type EngineCitation,
} from '../contracts/engine.ts';
import { errorFromStatus, uniqueCitations, type Fetch } from './http.ts';

/**
 * A long search turn can stop with `pause_turn`; sending the paused message
 * back continues it. More than this many continuations is treated as a
 * failure, so one answer cannot keep spending.
 */
const MAX_CONTINUATIONS = 2;

/** Room for thinking and a long answer, within one non-streaming request. */
const MAX_TOKENS = 16_000;

/** The SDK's errors as EngineErrors. Anything else is passed on as it is. */
function toEngineError(error: unknown, signal: AbortSignal): unknown {
  if (signal.aborted || error instanceof Anthropic.APIUserAbortError) {
    return new EngineError('timeout', 'Anthropic did not answer in time', {
      cause: error,
    });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new EngineError(
      'retryable',
      `Anthropic network error: ${error.message}`,
      { cause: error },
    );
  }
  if (error instanceof Anthropic.APIError && error.status !== undefined) {
    return errorFromStatus(
      'Anthropic',
      error.status,
      error.headers ?? new Headers(),
      error.error,
    );
  }
  return error;
}

export function createAnthropicAdapter(opts: {
  apiKey: string;
  model: string;
  fetch?: Fetch;
}): EngineAdapter {
  const client = new Anthropic({
    apiKey: opts.apiKey,
    maxRetries: 0,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });

  return {
    id: 'anthropic',
    async ask(prompt, { signal }): Promise<EngineAnswer> {
      const messages: BetaMessageParam[] = [{ role: 'user', content: prompt }];
      const replies: BetaMessage[] = [];
      let requestId: string | undefined;

      try {
        for (let turn = 0; turn <= MAX_CONTINUATIONS; turn++) {
          const { data, request_id } = await client.beta.messages
            .create(
              {
                model: opts.model,
                max_tokens: MAX_TOKENS,
                messages,
                tools: [{ type: 'web_search_20260318', name: 'web_search' }],
                // When the model declines for policy reasons, the API retries
                // on its default substitute model, and `model` says which one
                // answered.
                betas: ['server-side-fallback-2026-07-01'],
                fallbacks: 'default',
              },
              { signal },
            )
            .withResponse();
          replies.push(data);
          requestId ??= request_id ?? undefined;
          if (data.stop_reason !== 'pause_turn') break;
          messages.push({ role: 'assistant', content: data.content });
        }
      } catch (error) {
        throw toEngineError(error, signal);
      }

      const last = replies.at(-1)!;
      if (last.stop_reason === 'refusal') {
        throw new EngineError(
          'permanent',
          `Anthropic refused (${last.stop_details?.category ?? 'no category'})`,
        );
      }
      if (last.stop_reason === 'pause_turn') {
        throw new EngineError(
          'permanent',
          `Anthropic did not finish after ${MAX_CONTINUATIONS} continuations`,
        );
      }

      const blocks = replies.flatMap((reply) => reply.content);
      const text = blocks
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('');
      if (text.trim() === '') {
        throw new EngineError('permanent', 'Anthropic returned no answer text');
      }
      const citations = blocks.flatMap((block): EngineCitation[] =>
        block.type === 'text'
          ? (block.citations ?? []).flatMap((c) =>
              c.type === 'web_search_result_location'
                ? [{ url: c.url, ...(c.title ? { title: c.title } : {}) }]
                : [],
            )
          : [],
      );

      // Cache reads and writes are input too. Pricing them all at the base
      // input rate errs high, which is the safe side for the budget.
      const sum = (pick: (reply: BetaMessage) => number | null | undefined) =>
        replies.reduce((total, reply) => total + (pick(reply) ?? 0), 0);

      return {
        text,
        citations: uniqueCitations(citations),
        model: last.model,
        requestId,
        usage: {
          inputTokens: sum(
            (r) =>
              r.usage.input_tokens +
              (r.usage.cache_read_input_tokens ?? 0) +
              (r.usage.cache_creation_input_tokens ?? 0),
          ),
          outputTokens: sum((r) => r.usage.output_tokens),
          searchCalls: sum((r) => r.usage.server_tool_use?.web_search_requests),
        },
        raw: replies.length === 1 ? replies[0] : replies,
      };
    },
  };
}
