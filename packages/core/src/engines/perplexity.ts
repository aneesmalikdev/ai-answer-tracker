// Perplexity, through the Agent API with the web search tool. The Sonar
// Chat Completions API it replaces shut down on 27 September 2026.
// https://docs.perplexity.ai/api-reference/agent-post
// https://docs.perplexity.ai/docs/agent-api/tools/web-search

import * as z from 'zod';
import {
  EngineError,
  type EngineAdapter,
  type EngineAnswer,
} from '../contracts/engine.ts';
import { postJson, uniqueCitations, type Fetch } from './http.ts';

const ENDPOINT = 'https://api.perplexity.ai/v1/agent';

// Only the fields the adapter reads. Everything else is kept in `raw`.
const MessageSchema = z.looseObject({
  type: z.literal('message'),
  content: z.array(
    z.looseObject({
      type: z.string(),
      text: z.string().optional(),
      annotations: z
        .array(
          z.looseObject({
            type: z.string(),
            url: z.string().optional(),
            title: z.string().optional(),
          }),
        )
        .optional(),
    }),
  ),
});

const SearchResultsSchema = z.looseObject({
  type: z.literal('search_results'),
  results: z.array(z.looseObject({ url: z.string(), title: z.string() })),
});

const ResponseSchema = z.object({
  id: z.string(),
  model: z.string(),
  status: z.string(),
  error: z.object({ message: z.string().optional() }).nullish(),
  output: z.array(z.looseObject({ type: z.string() })),
  usage: z.object({
    input_tokens: z.number(),
    output_tokens: z.number(),
    tool_calls_details: z
      .record(z.string(), z.looseObject({ invocation: z.number().optional() }))
      .nullish(),
  }),
});

export function createPerplexityAdapter(opts: {
  apiKey: string;
  model: string;
  fetch?: Fetch;
}): EngineAdapter {
  return {
    id: 'perplexity',
    async ask(prompt, { signal }): Promise<EngineAnswer> {
      const { headers, body } = await postJson('Perplexity', ENDPOINT, {
        headers: { authorization: `Bearer ${opts.apiKey}` },
        body: {
          model: opts.model,
          input: prompt,
          // A model chosen by name searches only when it has this tool.
          tools: [{ type: 'web_search' }],
          // The answer is stored here; Perplexity need not keep a copy.
          store: false,
        },
        signal,
        fetch: opts.fetch,
      });

      const parsed = ResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new EngineError(
          'permanent',
          `Perplexity response has an unexpected shape: ${z.prettifyError(parsed.error)}`,
        );
      }
      const response = parsed.data;
      if (response.status !== 'completed') {
        const reason = response.error?.message;
        throw new EngineError(
          'permanent',
          `Perplexity response is ${response.status}${reason ? ` (${reason})` : ''}`,
        );
      }

      const texts = response.output
        .flatMap((item) => {
          const message = MessageSchema.safeParse(item);
          return message.success ? message.data.content : [];
        })
        .filter((part) => part.type === 'output_text');
      const text = texts.map((part) => part.text ?? '').join('');
      if (text.trim() === '') {
        throw new EngineError(
          'permanent',
          'Perplexity returned no answer text',
        );
      }

      const searches = response.output.flatMap((item) => {
        const results = SearchResultsSchema.safeParse(item);
        return results.success ? [results.data] : [];
      });

      // The sources the answer cites, when the response marks them.
      // Otherwise every search result, which the documentation calls the
      // source of truth for citations. The answer's [n] markers depend on the
      // prompt, and the prompt is sent as written, so they are not parsed.
      const cited = texts.flatMap((part) =>
        (part.annotations ?? []).flatMap((a) =>
          a.type === 'url_citation' && a.url
            ? [{ url: a.url, ...(a.title ? { title: a.title } : {}) }]
            : [],
        ),
      );
      const citations =
        cited.length > 0
          ? cited
          : searches.flatMap((search) =>
              search.results.map((r) => ({ url: r.url, title: r.title })),
            );

      // The billable count is the web search tool's invocations. The
      // documentation's example names it `search_web`. Without it, each
      // search results item stands for one search.
      const searchCalls =
        response.usage.tool_calls_details?.search_web?.invocation ??
        searches.length;

      return {
        text,
        citations: uniqueCitations(citations),
        model: response.model,
        requestId: headers.get('x-request-id') ?? response.id,
        usage: {
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
          searchCalls,
        },
        raw: body,
      };
    },
  };
}
