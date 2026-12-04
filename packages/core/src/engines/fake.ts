// An engine adapter that calls nothing. Tests and local development use it, so
// no run spends money by accident. It can also fail or slow down on purpose,
// which is how the collector's retries and timeouts are tested.

import { setTimeout as wait } from 'node:timers/promises';
import {
  EngineError,
  type EngineAdapter,
  type EngineAnswer,
  type EngineId,
} from '../contracts/engine.ts';

/** Decides whether one call fails: the error to throw, or nothing to answer. */
export type FailureRule = (call: number) => EngineError | undefined;

export interface FakeAdapterOptions {
  /**
   * Waits this long before answering. When the caller's signal aborts first,
   * the call fails with a `timeout` error, as a real adapter's would.
   */
  delayMs?: number;
  /**
   * Decides whether one call fails. It gets the call number, counted from 1
   * for each adapter, and returns the error to throw, or nothing to answer.
   */
  failure?: FailureRule;
  /** Brands the canned answers name and cite, so the parser has work to do. */
  brands?: readonly { name: string; domain: string | null }[];
}

/** Fails the first `count` calls with `error`, then answers. */
export function failFirst(
  count: number,
  error: () => EngineError,
): FailureRule {
  return (call) => (call <= count ? error() : undefined);
}

/** Fails each call with a retryable HTTP 503 with probability `rate`. */
export function failRandomly(
  rate: number,
  random: () => number = Math.random,
): FailureRule {
  return () =>
    random() < rate
      ? new EngineError('retryable', 'Fake engine: service unavailable', {
          httpStatus: 503,
        })
      : undefined;
}

/** A small, stable hash, so the same prompt and call give the same answer. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

/** Roughly four characters per token, which is near enough for a fake. */
const tokens = (text: string) => Math.ceil(text.length / 4);

export function createFakeAdapter(
  id: EngineId,
  opts: FakeAdapterOptions = {},
): EngineAdapter {
  let calls = 0;

  return {
    id,
    async ask(prompt, { signal }): Promise<EngineAnswer> {
      const call = ++calls;
      try {
        if (opts.delayMs) await wait(opts.delayMs, undefined, { signal });
        signal.throwIfAborted();
      } catch (cause) {
        throw new EngineError('timeout', 'Fake engine: the call was aborted', {
          cause,
        });
      }

      const failure = opts.failure?.(call);
      if (failure) throw failure;

      // Pick up to three brands, starting at a place that depends on the
      // prompt and the call, so samples of one prompt differ.
      const pool = opts.brands ?? [];
      const start = hash(`${id} ${prompt} ${call}`);
      const named = pool.slice(0, 3).map((_, i) => {
        return pool[(start + i) % pool.length]!;
      });

      const text =
        named.length === 0
          ? `This is a canned answer from the fake ${id} engine. It names no product.`
          : `Teams asking this often look at ${named.map((b) => b.name).join(', ')}. ` +
            `${named[0]!.name} is the one mentioned first in this canned answer from the fake ${id} engine.`;

      const citations = [
        ...named
          .filter((brand) => brand.domain)
          .map((brand) => ({
            url: `https://${brand.domain}/`,
            title: brand.name,
          })),
        { url: 'https://reviews.example/ai-visibility-tools' },
      ];

      return {
        text,
        citations,
        model: `fake-${id}`,
        requestId: `fake-${id}-${call}`,
        usage: {
          inputTokens: tokens(prompt),
          outputTokens: tokens(text),
          searchCalls: 1,
        },
        raw: { fake: true, engine: id, call, text, citations },
      };
    },
  };
}
