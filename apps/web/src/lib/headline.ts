// The one sentence the first page leads with. It states what was measured and
// on how many answers, and nothing more.

import type { VisibilityResponse, VolatilityResponse } from '@tracker/core';
import { percent, plural } from './format.ts';

export interface Headline {
  /** The finding, as a sentence. */
  sentence: string;
  /** What the number was measured on. */
  sample: string;
}

/**
 * The disagreement rate when any question was asked at least twice in a day,
 * since that is what the project set out to measure. Otherwise the most-named
 * brand. Null when there are no parsed answers at all.
 */
export function headline(
  visibility: VisibilityResponse,
  volatility: VolatilityResponse,
): Headline | null {
  const { disagreementRate, answers } = volatility.overall;
  if (disagreementRate.n > 0) {
    return {
      sentence: `Asked the same question again on the same day, an engine named a different brand first in ${percent(disagreementRate.value)} of cases.`,
      sample: `${disagreementRate.count} of ${plural(disagreementRate.n, 'repeated question')}, ${plural(answers, 'answer')}`,
    };
  }

  // The API lists the brands by how often they are mentioned, most first.
  const top = visibility.brands[0];
  if (!top || top.overall.mentionRate.n === 0) return null;
  const { mentionRate, firstPlaceShare } = top.overall;
  if (mentionRate.count === 0) {
    return {
      sentence: 'No tracked brand is named in any answer so far.',
      sample: plural(mentionRate.n, 'answer'),
    };
  }
  return {
    sentence: `${top.name} is the most-named brand: it appears in ${percent(mentionRate.value)} of the answers, and is named first in ${percent(firstPlaceShare.value)} of those that name a tracked brand.`,
    sample: `${mentionRate.count} of ${plural(mentionRate.n, 'answer')}; first in ${firstPlaceShare.count} of ${firstPlaceShare.n}`,
  };
}
