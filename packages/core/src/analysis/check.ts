// Turns a model's reply into what is stored, and refuses a reply that cannot
// be trusted. A model can leave a product out, invent a quote, or name a
// product the answer never mentions; nothing of that reaches the database.

import * as z from 'zod';
import {
  AnalyserReplySchema,
  BEST_FOR_MAX_LENGTH,
  EVIDENCE_MAX_LENGTH,
  MAX_OTHER_PRODUCTS,
  MAX_STRENGTHS,
  StrengthSchema,
  type AnswerAnalysis,
  type MentionAnalysis,
  type OtherProduct,
  type Strength,
} from '../contracts/analysis.ts';
import { EngineError } from '../contracts/engine.ts';

/** Lower case, letters and digits only: "SE Ranking" and "SERanking" are one key. */
export function nameKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Text as it is compared: lower case, with markdown marks and runs of white
 * space reduced to one space. A quote copied from a markdown answer matches
 * with or without its asterisks.
 */
function plain(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[*_`#>|]+/g, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

const clip = (text: string, max: number) =>
  text.length <= max ? text : text.slice(0, max).trimEnd();

/** An empty string means "nothing to say". */
const orNull = (text: string, max: number): string | null => {
  const trimmed = text.trim();
  return trimmed === '' ? null : clip(trimmed, max);
};

export interface CheckInput {
  /** The answer's text. */
  text: string;
  /** The tracked brands the parser found in the answer, in its order. */
  named: readonly { id: number; name: string }[];
  /** Every name and alias the project tracks: none of them is an "other" product. */
  tracked: readonly string[];
}

/**
 * Validates a model's reply against the answer it describes.
 *
 * Rejects with a retryable EngineError when the reply has the wrong shape or
 * does not cover exactly the products it was given: another attempt can give
 * a usable reply. Smaller faults are repaired:
 * - a strength outside the list, or a repeated one, is dropped;
 * - a quote that is not in the answer becomes null;
 * - an "other" product that is tracked, repeated, or not in the answer is dropped.
 */
export function checkReply(json: unknown, input: CheckInput): AnswerAnalysis {
  const parsed = AnalyserReplySchema.safeParse(json);
  if (!parsed.success) {
    throw new EngineError(
      'retryable',
      `The model's reply has an unexpected shape: ${z.prettifyError(parsed.error)}`,
    );
  }
  const reply = parsed.data;
  const answer = plain(input.text);
  const answerKey = nameKey(input.text);

  const byKey = new Map<string, (typeof reply.products)[number]>();
  for (const product of reply.products) {
    const key = nameKey(product.name);
    if (byKey.has(key)) {
      throw new EngineError(
        'retryable',
        `The model described "${product.name}" twice`,
      );
    }
    byKey.set(key, product);
  }
  if (byKey.size !== input.named.length) {
    throw new EngineError(
      'retryable',
      `The model described ${byKey.size} products; it was given ${input.named.length}`,
    );
  }

  const mentions: MentionAnalysis[] = input.named.map((brand) => {
    const product = byKey.get(nameKey(brand.name));
    if (!product) {
      throw new EngineError('retryable', `The model left out "${brand.name}"`);
    }
    const strengths: Strength[] = [];
    for (const value of product.strengths) {
      const strength = StrengthSchema.safeParse(value);
      if (strength.success && !strengths.includes(strength.data)) {
        strengths.push(strength.data);
      }
    }
    const evidence = orNull(product.evidence, EVIDENCE_MAX_LENGTH);
    return {
      brandId: brand.id,
      sentiment: product.sentiment,
      role: product.role,
      strengths: strengths.slice(0, MAX_STRENGTHS),
      bestFor: orNull(product.best_for, BEST_FOR_MAX_LENGTH),
      evidence:
        evidence !== null && answer.includes(plain(evidence)) ? evidence : null,
    };
  });

  const trackedKeys = new Set(input.tracked.map(nameKey));
  const seen = new Set<string>();
  const others: OtherProduct[] = [];
  for (const raw of reply.others) {
    const name = clip(raw.trim(), BEST_FOR_MAX_LENGTH);
    const key = nameKey(name);
    if (key === '' || trackedKeys.has(key) || seen.has(key)) continue;
    // A name the answer does not contain was not named by the answer.
    if (!answerKey.includes(key)) continue;
    seen.add(key);
    others.push({ name, nameKey: key });
    if (others.length === MAX_OTHER_PRODUCTS) break;
  }

  return { mentions, others };
}
