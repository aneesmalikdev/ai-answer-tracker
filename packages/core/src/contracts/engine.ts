// The contract between an engine adapter and whatever calls it: the collector
// now, a queue worker later.

import * as z from 'zod';

/** One AI engine, called through its official API with web search on. */
export interface EngineAdapter {
  id: 'openai' | 'anthropic' | 'google' | 'perplexity';
  /**
   * Sends `prompt` as one plain user message: no system prompt, default
   * temperature, no earlier turns. Resolves with the answer or rejects with an
   * EngineError. The caller owns the timeout and cancels through `signal`.
   */
  ask(prompt: string, opts: { signal: AbortSignal }): Promise<EngineAnswer>;
}

/** One answer, in the same shape whichever provider gave it. */
export interface EngineAnswer {
  text: string;
  /** The sources the provider reports, in the provider's order. */
  citations: { url: string; title?: string }[];
  model: string; // as reported by the provider
  requestId?: string;
  usage: { inputTokens: number; outputTokens: number; searchCalls?: number };
  /** The provider's full response body, stored so an answer can be parsed again. */
  raw: unknown;
}

/**
 * The only error an adapter throws.
 * - `retryable`: HTTP 429, 5xx, and network failures.
 * - `permanent`: HTTP 400, 401, 403, and refusals. Trying again cannot help.
 * - `timeout`: the call was aborted through its signal.
 */
export class EngineError extends Error {
  kind: 'retryable' | 'permanent' | 'timeout';
  httpStatus?: number;
  /** From the provider's `retry-after` header, when it sent one. */
  retryAfterMs?: number;

  constructor(
    kind: EngineError['kind'],
    message: string,
    opts: { httpStatus?: number; retryAfterMs?: number; cause?: unknown } = {},
  ) {
    super(message, opts.cause === undefined ? {} : { cause: opts.cause });
    this.name = 'EngineError';
    this.kind = kind;
    this.httpStatus = opts.httpStatus;
    this.retryAfterMs = opts.retryAfterMs;
  }
}

// Names for the inline types above, so other files do not repeat them.
export type EngineId = EngineAdapter['id'];
export type EngineCitation = EngineAnswer['citations'][number];
export type EngineUsage = EngineAnswer['usage'];
export type EngineErrorKind = EngineError['kind'];

/** Every engine id, for loops and validation. Also the ids in the `engines` table. */
export const ENGINE_IDS = [
  'openai',
  'anthropic',
  'google',
  'perplexity',
] as const satisfies readonly EngineId[];

export const EngineIdSchema = z.enum(ENGINE_IDS);
