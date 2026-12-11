// The price table behind `analyses.cost_usd`, for a provider that does not
// report the cost of a call itself. As in ../prices.ts, every figure is an
// estimate from list prices copied on `checkedOn`.
//
// A model with no entry has no price: its cost is stored as null, and the
// daily budget cannot count it. A free model needs no entry.

import type { AnalysisProvider } from '../contracts/analysis.ts';

export interface AnalysisPrice {
  provider: AnalysisProvider;
  /** The model id as it is requested. */
  model: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  checkedOn: string;
  sourceUrl: string;
}

export const ANALYSIS_PRICES: readonly AnalysisPrice[] = [
  {
    // Paid tier, standard. The output price covers thinking tokens, which
    // the adapter adds to the output count.
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    inputUsdPerMTok: 0.3,
    outputUsdPerMTok: 2.5,
    checkedOn: '2026-12-11',
    sourceUrl: 'https://aistudio.google.com/docs/pricing',
  },
];

/** The estimated cost of one call in US dollars, or null when the model has no price. */
export function analysisCostUsd(
  provider: AnalysisProvider,
  model: string,
  usage: { inputTokens: number; outputTokens: number },
  prices: readonly AnalysisPrice[] = ANALYSIS_PRICES,
): number | null {
  const price = prices.find(
    (entry) => entry.provider === provider && entry.model === model,
  );
  if (!price) return null;
  return (
    (usage.inputTokens * price.inputUsdPerMTok +
      usage.outputTokens * price.outputUsdPerMTok) /
    1_000_000
  );
}
