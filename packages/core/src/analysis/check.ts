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
import type { ParserBrand } from '../contracts/parser.ts';
import { parseAnswer } from '../parser/parse.ts';

/** Lower case, letters and digits only: "SE Ranking" and "SERanking" are one key. */
export function nameKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Tabs and line breaks. */
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;
/**
 * Control characters, the characters that override the direction text is
 * shown in, and characters that show nothing: zero-width spaces, the soft
 * hyphen, and the tag block. PostgreSQL refuses U+0000 in text, and none of
 * them belongs in a phrase or a name. The joiners U+200C and U+200D stay:
 * some scripts and emoji need them.
 */
const UNSAFE =
  /[\p{Cc}\u00AD\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/gu;

/** Text a model or an error wrote, made safe to store: one line, no control characters. */
export function cleanText(text: string): string {
  return text.replace(BREAKS, ' ').replace(UNSAFE, '');
}

/**
 * A phrase or a name is plain words. One that starts a tag or holds a link is
 * not shown to anyone. "teams of <10 people" is neither.
 */
const hasMarkup = (text: string) => /<[a-z/!]|:\/\/|\bwww\./i.test(text);

const clip = (text: string, max: number) =>
  text.length <= max ? text : text.slice(0, max).trimEnd();

/** A markdown link or image, `[text](url)`. The text may hold one pair of brackets. */
const LINK =
  /!?\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"\n]*")?\)/g;
/** A citation marker: `[3]`, `[3, 4]`, or `[^3]`. */
const CITATION_MARK = /\[\^?\d+(?:\s*[,\u2013-]\s*\d+)*\]/g;

/**
 * Text with each markdown link or image reduced to its text and citation
 * markers dropped. A link's address and title are not words of the answer.
 */
export function withoutLinks(text: string): string {
  return text
    .normalize('NFKC')
    .replace(LINK, '$1')
    .replace(CITATION_MARK, '')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Text as a quote is compared: its letters and digits, in lower case. A link
 * is reduced to its text and citation markers are dropped first, because a
 * model copies a sentence without them. Markdown marks, backslash escapes,
 * dashes, quote marks, and white space all go with the punctuation, so a
 * quote matches however it was copied.
 */
export function quoteKey(text: string): string {
  return nameKey(withoutLinks(text));
}

/**
 * The fewest letters and digits a quote may have. Fewer than this is not a
 * phrase, and a few letters can match by chance across two words. Of the 1,144
 * quotes stored on 11 December 2026 the shortest had 6.
 */
export const MIN_QUOTE_KEY_LENGTH = 6;

const WORD = String.raw`[\p{L}\p{N}]`;
const NOT_WORD = String.raw`[^\p{L}\p{N}]`;

/**
 * Whether `text` (lower case) holds the letters and digits of `key` as whole
 * words: "seranking" is in "se ranking is cheap", "conductor" is not in
 * "semiconductor".
 */
function hasWords(text: string, key: string): boolean {
  const body = [...key].join(`${NOT_WORD}*`);
  return new RegExp(`(?<!${WORD})${body}(?!${WORD})`, 'iu').test(text);
}

/** What the checker needs to know of a tracked brand. A `brands` row can be passed as it is. */
export type TrackedBrand = Pick<
  ParserBrand,
  'id' | 'name' | 'aliases' | 'caseSensitive'
>;

export interface CheckInput {
  /** The answer's text. */
  text: string;
  /** The tracked brands the parser found in the answer, in its order. */
  named: readonly { id: number; name: string }[];
  /**
   * Every brand the project tracks. Neither a brand nor a product that
   * carries a brand's name is an "other" product.
   */
  brands: readonly TrackedBrand[];
}

/**
 * Validates a model's reply against the answer it describes.
 *
 * Rejects with a retryable EngineError when the reply has the wrong shape,
 * leaves out a product it was given, or describes one twice: another attempt
 * can give a usable reply. Smaller faults are repaired:
 * - an entry for a product that was not given is ignored, and an entry named
 *   by an alias of a given brand counts as that brand;
 * - a strength outside the list, or a repeated one, is dropped;
 * - a quote that is not in the answer, or is shorter than a phrase, becomes null;
 * - a `best_for` that holds markup or a link becomes null;
 * - an "other" product is dropped when it is repeated, holds markup or a
 *   link, is not in the answer as whole words, or is a tracked brand or
 *   carries one's name, such as a plan or a product line of that brand;
 * - control characters are removed from every text that is kept.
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
  const answerQuoteKey = quoteKey(input.text);
  const answerLower = input.text.normalize('NFKC').toLowerCase();

  // The keys a given brand answers to: its name first, then its aliases.
  const aliases = new Map(input.brands.map((b) => [b.id, b.aliases]));
  const givenByKey = new Map<string, number>();
  for (const brand of input.named) {
    givenByKey.set(nameKey(brand.name), brand.id);
  }
  for (const brand of input.named) {
    for (const alias of aliases.get(brand.id) ?? []) {
      const key = nameKey(alias);
      if (key !== '' && !givenByKey.has(key)) givenByKey.set(key, brand.id);
    }
  }

  const entries = new Map<number, (typeof reply.products)[number]>();
  for (const product of reply.products) {
    const brandId = givenByKey.get(nameKey(product.name));
    // An entry for a product that was not given says nothing that is stored.
    if (brandId === undefined) continue;
    if (entries.has(brandId)) {
      throw new EngineError(
        'retryable',
        `The model described "${clip(cleanText(product.name), BEST_FOR_MAX_LENGTH)}" twice`,
      );
    }
    entries.set(brandId, product);
  }

  const mentions: MentionAnalysis[] = input.named.map((brand) => {
    const product = entries.get(brand.id);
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
    const bestFor = cleanText(product.best_for).trim();
    // The whole quote is looked for; its first part is what is stored. It is
    // stored without its links, so every letter and digit kept is one the
    // comparison saw: a link's address or title cannot carry other words in.
    const evidence = withoutLinks(cleanText(product.evidence));
    const key = nameKey(evidence);
    return {
      brandId: brand.id,
      sentiment: product.sentiment,
      role: product.role,
      strengths: strengths.slice(0, MAX_STRENGTHS),
      bestFor:
        bestFor === '' || hasMarkup(bestFor)
          ? null
          : clip(bestFor, BEST_FOR_MAX_LENGTH),
      evidence:
        key.length >= MIN_QUOTE_KEY_LENGTH && answerQuoteKey.includes(key)
          ? clip(evidence, EVIDENCE_MAX_LENGTH)
          : null,
    };
  });

  const parserBrands = input.brands.map((brand) => ({
    id: brand.id,
    name: brand.name,
    aliases: [...brand.aliases],
    caseSensitive: brand.caseSensitive,
    domain: null,
  }));
  const trackedKeys = new Set(
    input.brands.flatMap((b) => [b.name, ...b.aliases]).map(nameKey),
  );
  const seen = new Set<string>();
  const others: OtherProduct[] = [];
  for (const raw of reply.others) {
    const cleaned = cleanText(raw).trim();
    if (hasMarkup(cleaned)) continue;
    const name = clip(cleaned, BEST_FOR_MAX_LENGTH);
    const key = nameKey(name);
    if (key === '' || trackedKeys.has(key) || seen.has(key)) continue;
    // A name the parser finds a tracked brand in is that brand's product:
    // "Summit Pro" when Summit is tracked. The parser's own matcher decides,
    // so "Summitry" is kept.
    const carriesBrand =
      parseAnswer({ text: name, citations: [], brands: parserBrands }).mentions
        .length > 0;
    if (carriesBrand) continue;
    // A name the answer does not write as whole words was not named by it.
    if (!hasWords(answerLower, key)) continue;
    seen.add(key);
    others.push({ name, nameKey: key });
    if (others.length === MAX_OTHER_PRODUCTS) break;
  }

  return { mentions, others };
}
