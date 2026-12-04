// OpenAI, through the Responses API with the web search tool.
// https://developers.openai.com/api/docs/guides/tools-web-search
// https://developers.openai.com/api/reference/resources/responses/methods/create

import * as z from 'zod';
import {
  EngineError,
  type EngineAdapter,
  type EngineAnswer,
} from '../contracts/engine.ts';
import { postJson, uniqueCitations, type Fetch } from './http.ts';

const ENDPOINT = 'https://api.openai.com/v1/responses';

// Only the fields the adapter reads. Everything else is kept in `raw`.
const ContentSchema = z.looseObject({
  type: z.string(),
  text: z.string().optional(),
  refusal: z.string().optional(),
  annotations: z
    .array(
      z.looseObject({
        type: z.string(),
        url: z.string().optional(),
        title: z.string().optional(),
      }),
    )
    .optional(),
});

const MessageSchema = z.looseObject({
  type: z.literal('message'),
  content: z.array(ContentSchema),
});

const ResponseSchema = z.object({
  id: z.string(),
  model: z.string(),
  status: z.string(),
  incomplete_details: z.object({ reason: z.string() }).nullish(),
  output: z.array(z.looseObject({ type: z.string() })),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }),
  tool_usage: z
    .object({
      web_search: z.object({ num_requests: z.number() }).nullish(),
    })
    .nullish(),
});

export function createOpenAiAdapter(opts: {
  apiKey: string;
  model: string;
  fetch?: Fetch;
}): EngineAdapter {
  return {
    id: 'openai',
    async ask(prompt, { signal }): Promise<EngineAnswer> {
      const { headers, body } = await postJson('OpenAI', ENDPOINT, {
        headers: { authorization: `Bearer ${opts.apiKey}` },
        body: {
          model: opts.model,
          input: prompt,
          tools: [{ type: 'web_search' }],
          // The answer is stored here; OpenAI need not keep a copy.
          store: false,
        },
        signal,
        fetch: opts.fetch,
      });

      const parsed = ResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new EngineError(
          'permanent',
          `OpenAI response has an unexpected shape: ${z.prettifyError(parsed.error)}`,
        );
      }
      const response = parsed.data;
      if (response.status !== 'completed') {
        const reason = response.incomplete_details?.reason;
        throw new EngineError(
          'permanent',
          `OpenAI response is ${response.status}${reason ? ` (${reason})` : ''}`,
        );
      }

      const parts = response.output.flatMap((item) => {
        const message = MessageSchema.safeParse(item);
        return message.success ? message.data.content : [];
      });
      const refusal = parts.find((part) => part.type === 'refusal');
      if (refusal) {
        throw new EngineError(
          'permanent',
          `OpenAI refused: ${refusal.refusal ?? ''}`,
        );
      }
      const texts = parts.filter((part) => part.type === 'output_text');
      const text = texts.map((part) => part.text ?? '').join('');
      if (text.trim() === '') {
        throw new EngineError('permanent', 'OpenAI returned no answer text');
      }

      const citations = texts.flatMap((part) =>
        (part.annotations ?? []).flatMap((a) =>
          a.type === 'url_citation' && a.url
            ? [{ url: a.url, ...(a.title ? { title: a.title } : {}) }]
            : [],
        ),
      );

      // The billable count when OpenAI reports it; otherwise the search
      // actions among the web search calls. Opening a page is not a search.
      const searchCalls =
        response.tool_usage?.web_search?.num_requests ??
        response.output.filter(
          (item) =>
            item.type === 'web_search_call' &&
            (item as { action?: { type?: unknown } }).action?.type === 'search',
        ).length;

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
