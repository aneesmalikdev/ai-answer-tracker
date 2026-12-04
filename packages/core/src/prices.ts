// The price table behind `responses.cost_usd`.
//
// Every figure is an estimate: tokens and searches as the provider reports
// them, multiplied by list prices copied from the provider's pricing page on
// `checkedOn`. Free allowances, cached-input discounts, and taxes are left
// out, so the estimate errs high. The provider's own billing page is the
// real number.

import type { EngineId, EngineUsage } from './contracts/engine.ts';

export interface Price {
  engineId: EngineId;
  /** The model id as the `engines` table requests it. */
  model: string;
  /** The first UTC day this price applies. Omitted when it has no start. */
  from?: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  /** What one search costs, for providers that bill searches on top of tokens. */
  searchUsd: number;
  checkedOn: string;
  sourceUrl: string;
  note?: string;
}

export const PRICES: readonly Price[] = [
  {
    engineId: 'openai',
    model: 'gpt-6.2-sol',
    inputUsdPerMTok: 2,
    outputUsdPerMTok: 10,
    searchUsd: 10 / 1000,
    checkedOn: '2026-12-03',
    sourceUrl: 'https://developers.openai.com/api/docs/pricing',
    note: 'Web search is $10 per 1,000 calls, and search content is billed as input tokens at the model rate.',
  },
  {
    engineId: 'anthropic',
    model: 'claude-opus-5-5',
    inputUsdPerMTok: 4,
    outputUsdPerMTok: 20,
    searchUsd: 10 / 1000,
    checkedOn: '2026-12-03',
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    note: 'Web search is $10 per 1,000 searches. Search results count as input tokens.',
  },
  {
    engineId: 'google',
    model: 'gemini-3.8-flash',
    inputUsdPerMTok: 0.75,
    outputUsdPerMTok: 3.75,
    searchUsd: 14 / 1000,
    checkedOn: '2026-12-03',
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
    note: 'Thinking tokens are billed as output. Grounding is $14 per 1,000 search queries after 5,000 free a month; the free allowance is ignored here.',
  },
  {
    engineId: 'google',
    model: 'gemini-3.8-flash',
    from: '2027-01-01',
    inputUsdPerMTok: 1.5,
    outputUsdPerMTok: 7.5,
    searchUsd: 14 / 1000,
    checkedOn: '2026-12-03',
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
    note: 'The pricing page announces this rise for 1 January 2027.',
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

/** Rounded to six decimals, the scale of `responses.cost_usd`. */
export function estimateCostUsd(price: Price, usage: EngineUsage): number {
  const usd =
    (usage.inputTokens * price.inputUsdPerMTok) / 1_000_000 +
    (usage.outputTokens * price.outputUsdPerMTok) / 1_000_000 +
    (usage.searchCalls ?? 0) * price.searchUsd;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
