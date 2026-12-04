// The price table behind `responses.cost_usd`.
//
// Every figure is an estimate: tokens and searches as the provider reports
// them, multiplied by list prices copied from the provider's pricing page on
// `checkedOn`. Cached-input discounts and taxes are left out, so the estimate
// errs high. The one free allowance counted is Gemini's monthly free
// searches (`freeSearchesPerMonth`). The provider's own billing page is the
// real number.

import type { EngineId, EngineUsage } from './contracts/engine.ts';

/** Prices for one answer. */
interface Rates {
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
}

export interface Price extends Rates {
  engineId: EngineId;
  /** The model id as the `engines` table requests it. */
  model: string;
  /** The first UTC day this price applies. Omitted when it has no start. */
  from?: string;
  /**
   * Higher token prices for an answer whose input is over `aboveInputTokens`.
   * Providers apply them per request. An answer can be several requests (an
   * Anthropic turn that was continued), and its tokens are added up, so a
   * long answer is priced high as a whole: the estimate errs high.
   */
  longContext?: Rates & { aboveInputTokens: number };
  /** What one search costs, for providers that bill searches on top of tokens. */
  searchUsd: number;
  /**
   * Searches a month that cost nothing, shared by every model of the engine.
   * The caller says how many this month has used already.
   */
  freeSearchesPerMonth?: number;
  checkedOn: string;
  sourceUrl: string;
  note?: string;
}

export const PRICES: readonly Price[] = [
  {
    engineId: 'openai',
    model: 'gpt-6-luna',
    inputUsdPerMTok: 0.1,
    outputUsdPerMTok: 0.5,
    longContext: {
      aboveInputTokens: 272_000,
      inputUsdPerMTok: 0.2,
      outputUsdPerMTok: 0.75,
    },
    searchUsd: 10 / 1000,
    checkedOn: '2026-12-03',
    sourceUrl: 'https://developers.openai.com/api/docs/pricing',
    note: 'Web search is $10 per 1,000 calls, and search content is billed as input tokens at the model rate. Long context is "over 272K input tokens"; 272,000 is the lower reading of 272K.',
  },
  {
    engineId: 'anthropic',
    model: 'claude-haiku-5-5',
    inputUsdPerMTok: 0.1,
    outputUsdPerMTok: 0.5,
    longContext: {
      aboveInputTokens: 100_000,
      inputUsdPerMTok: 0.5,
      outputUsdPerMTok: 2.5,
    },
    searchUsd: 10 / 1000,
    checkedOn: '2026-12-03',
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    note: 'Web search is $10 per 1,000 searches. Search results count as input tokens. A request whose prompt is over 100,000 tokens pays the higher prices.',
  },
  {
    engineId: 'google',
    model: 'gemini-3.1-flash-lite',
    inputUsdPerMTok: 0.25,
    outputUsdPerMTok: 1.5,
    searchUsd: 14 / 1000,
    freeSearchesPerMonth: 5_000,
    checkedOn: '2026-12-03',
    sourceUrl: 'https://aistudio.google.com/docs/pricing',
    note: 'Thinking tokens are billed as output. Grounding is $14 per 1,000 search queries after 5,000 free a month, shared by all Gemini 3 and newer models, on a project with billing on.',
  },
  {
    engineId: 'perplexity',
    model: 'perplexity/sonar',
    inputUsdPerMTok: 0.25,
    outputUsdPerMTok: 2.5,
    searchUsd: 2.5 / 1000,
    checkedOn: '2026-12-03',
    sourceUrl: 'https://docs.perplexity.ai/docs/getting-started/pricing',
    note: 'The standard web_search tool is $2.50 per 1,000 invocations.',
  },
];

/**
 * The price of `model` on the UTC day of `at`: the entry with the latest
 * `from` that is not after that day. Undefined when the table has none, and
 * the collector refuses to call a model it cannot price.
 */
export function findPrice(
  engineId: EngineId,
  model: string,
  at: Date = new Date(),
  table: readonly Price[] = PRICES,
): Price | undefined {
  const day = at.toISOString().slice(0, 10);
  return table
    .filter((p) => p.engineId === engineId && p.model === model)
    .filter((p) => (p.from ?? '') <= day)
    .sort((a, b) => (b.from ?? '').localeCompare(a.from ?? ''))[0];
}

/**
 * The cost of one answer, rounded to six decimals, the scale of
 * `responses.cost_usd`. `searchesThisMonth` is how many searches the engine
 * made earlier this month; it matters only for a price with free searches.
 */
export function estimateCostUsd(
  price: Price,
  usage: EngineUsage,
  searchesThisMonth = 0,
): number {
  const rates =
    price.longContext && usage.inputTokens > price.longContext.aboveInputTokens
      ? price.longContext
      : price;
  const freeLeft = Math.max(
    0,
    (price.freeSearchesPerMonth ?? 0) - searchesThisMonth,
  );
  const paidSearches = Math.max(0, (usage.searchCalls ?? 0) - freeLeft);
  const usd =
    (usage.inputTokens * rates.inputUsdPerMTok) / 1_000_000 +
    (usage.outputTokens * rates.outputUsdPerMTok) / 1_000_000 +
    paidSearches * price.searchUsd;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
