// The contract of the answer parser: a pure function with no network call and
// no LLM. Its output uses the column names of the `mentions` and `citations`
// tables (as schema.ts spells them), so the worker stores a result by adding
// the columns the parser cannot know. parser.test.ts checks that at compile time.

import type { EngineCitation } from './engine.ts';

/**
 * Raise this when the parser's rules change, or when a tracked brand is
 * removed and stored answers must be read again. An added brand, or a brand
 * whose aliases the seed file changed, needs no new version: `pnpm promote`
 * and `pnpm seed` parse the answers concerned again. Every answer stores the
 * version that parsed it, and a backfill sends every answer below the current
 * version through the queue again.
 *
 * 2 (10 December 2026): three brands removed and three added.
 */
export const PARSER_VERSION = 2;

/** One tracked brand. A row of the `brands` table can be passed as it is. */
export interface ParserBrand {
  id: number;
  name: string;
  /** Other spellings that count as the same brand. */
  aliases: string[];
  /**
   * The brand's own registrable domain, lower case, with no scheme and no
   * `www.`, for example `example.com`. Null when the brand has none.
   */
  domain: string | null;
  /** True for a name that is also an ordinary word: match its exact capitals only. */
  caseSensitive: boolean;
}

export interface ParserInput {
  /** `responses.answer_text`, as the provider returned it. */
  text: string;
  /** `responses.citations`: the adapter's list, in the provider's order. */
  citations: EngineCitation[];
  /** Every brand of the answer's project. */
  brands: ParserBrand[];
}

/**
 * One tracked brand named in the answer's text. A brand that appears only in a
 * URL or only among the citations has no mention.
 *
 * Stored as a `mentions` row. The worker adds `responseId` and `parserVersion`.
 */
export interface ParsedMention {
  brandId: number;
  /** 1 = the first tracked brand named in the answer. Ranked by `firstOffset`. */
  position: number;
  /**
   * Where the first match starts, as a JavaScript string index into
   * `text.normalize('NFKC')`. To use it on the stored answer, normalise the
   * answer the same way first.
   */
  firstOffset: number;
  /** How many times the name or one of its aliases matched. */
  occurrences: number;
  /** The sentence that holds the first match, cut to about 300 characters. */
  snippet: string;
  /** True when one of the citations is on the brand's own domain. */
  cited: boolean;
}

/**
 * One cited source. Stored as a `citations` row. The worker adds `responseId`.
 */
export interface ParsedCitation {
  /** The citation's place in the adapter's list, starting at 1. */
  position: number;
  url: string;
  /** The registrable domain of `url`, lower case: `docs.example.com` gives `example.com`. */
  domain: string;
  title: string | null;
  /** The tracked brand whose domain equals `domain`, or null. */
  brandId: number | null;
}

export interface ParserOutput {
  /** At most one per brand, ordered by `position`. */
  mentions: ParsedMention[];
  /** Ordered by `position`. */
  citations: ParsedCitation[];
}

/** The parser's signature. The implementation is `parseAnswer` in `@tracker/core/parser`. */
export type ParseAnswer = (input: ParserInput) => ParserOutput;
