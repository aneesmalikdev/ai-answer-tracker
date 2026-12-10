// The analyser for tests and local development: it calls nothing and costs
// nothing. Its reading is made up from a hash of the answer, so the same
// answer always gets the same reading.

import {
  MENTION_ROLES,
  SENTIMENTS,
  STRENGTHS,
  type AnalyserInput,
  type AnalyserReply,
  type AnswerAnalyser,
} from '../contracts/analysis.ts';
import { EngineError } from '../contracts/engine.ts';

export interface FakeAnalyserOptions {
  /** Decides whether one call fails. It gets the call number, counted from 1. */
  failure?: (call: number) => EngineError | undefined;
  /** Replaces the made-up reply, to test what the checker does with it. */
  reply?: (input: AnalyserInput) => unknown;
  /** Other products the fake reports when the answer contains them. */
  others?: readonly string[];
  /** The cost each call reports, to test the daily budget. */
  costUsd?: number;
}

/** A small, stable hash. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

/** The first sentence of `text` that contains `name`, or an empty string. */
function sentenceWith(text: string, name: string): string {
  const sentence = text
    .split(/(?<=[.!?])\s+|\n+/)
    .find((part) => part.toLowerCase().includes(name.toLowerCase()));
  return sentence?.trim() ?? '';
}

/** The reply the fake makes up for one answer. */
export function fakeReply(
  input: AnalyserInput,
  others: readonly string[] = [],
): unknown {
  return {
    products: input.products.map((name, index) => {
      const h = hash(`${name} ${input.text.length}`);
      return {
        name,
        sentiment: SENTIMENTS[h % SENTIMENTS.length],
        // The first product of an answer is its top pick.
        role: index === 0 ? 'top_pick' : MENTION_ROLES[1 + (h % 3)],
        strengths: [STRENGTHS[h % STRENGTHS.length]],
        best_for: h % 2 === 0 ? 'small teams' : '',
        evidence: sentenceWith(input.text, name),
      };
    }),
    others: others.filter((name) =>
      input.text.toLowerCase().includes(name.toLowerCase()),
    ),
  };
}

export function createFakeAnalyser(
  opts: FakeAnalyserOptions = {},
): AnswerAnalyser {
  let calls = 0;
  return {
    provider: 'fake',
    model: 'fake-analyser',
    async analyse(input, { signal }): Promise<AnalyserReply> {
      const call = ++calls;
      if (signal.aborted) {
        throw new EngineError('timeout', 'Fake analyser: the call was aborted');
      }
      const failure = opts.failure?.(call);
      if (failure) throw failure;
      const json = opts.reply
        ? opts.reply(input)
        : fakeReply(input, opts.others);
      return {
        json,
        model: 'fake-analyser',
        usage: {
          inputTokens: Math.ceil(input.text.length / 4),
          outputTokens: Math.ceil(JSON.stringify(json).length / 4),
        },
        ...(opts.costUsd !== undefined ? { costUsd: opts.costUsd } : {}),
      };
    },
  };
}
