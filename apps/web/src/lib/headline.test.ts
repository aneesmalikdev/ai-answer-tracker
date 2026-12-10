import type { VisibilityResponse, VolatilityResponse } from '@tracker/core';
import { describe, expect, it } from 'vitest';
import { headline } from './headline.ts';

const common = {
  projectId: 1,
  range: { firstDay: '2026-12-09', lastDay: '2026-12-10' },
  generatedAt: '2026-12-10T12:00:00.000Z',
  engines: [],
};
const rate = (count: number, n: number) => ({
  value: n === 0 ? null : count / n,
  count,
  n,
});

function visibilityOf(
  brands: { name: string; mentioned: number; first: number }[],
  answers: number,
  withBrand: number,
): VisibilityResponse {
  return {
    ...common,
    days: [],
    brands: brands.map((brand, index) => ({
      brandId: index + 1,
      name: brand.name,
      overall: {
        mentionRate: rate(brand.mentioned, answers),
        averagePosition: { value: null, n: 0 },
        firstPlaceShare: rate(brand.first, withBrand),
        shareOfVoice: rate(0, 0),
        topThreeRate: rate(0, 0),
        citedRate: rate(0, 0),
      },
      byEngine: [],
      byDay: [],
    })),
  };
}

function volatilityOf(disagreeing: number, groups: number): VolatilityResponse {
  return {
    ...common,
    overall: {
      disagreementRate: rate(disagreeing, groups),
      setSimilarity: { value: groups === 0 ? null : 0.5, n: groups },
      answers: groups * 4,
    },
    byEngine: [],
    byPrompt: [],
  };
}

const visibility = visibilityOf(
  [
    { name: 'Acme', mentioned: 30, first: 12 },
    { name: 'Globex', mentioned: 10, first: 3 },
  ],
  60,
  48,
);

describe('headline', () => {
  it('leads with the disagreement rate when questions were repeated', () => {
    expect(headline(visibility, volatilityOf(9, 20))).toEqual({
      sentence:
        'Asked the same question again on the same day, an engine named a different brand first in 45% of cases.',
      sample: '9 of 20 repeated questions, 80 answers',
    });
  });

  it('falls back to the most-named brand when nothing was repeated', () => {
    expect(headline(visibility, volatilityOf(0, 0))).toEqual({
      sentence:
        'Acme is the most-named brand: it appears in 50% of the answers, and is named first in 25% of those that name a tracked brand.',
      sample: '30 of 60 answers; first in 12 of 48',
    });
  });

  it('says so when no answer names a tracked brand', () => {
    const none = visibilityOf([{ name: 'Acme', mentioned: 0, first: 0 }], 5, 0);

    expect(headline(none, volatilityOf(0, 0))).toEqual({
      sentence: 'No tracked brand is named in any answer so far.',
      sample: '5 answers',
    });
  });

  it('has nothing to say with no answers', () => {
    const empty = visibilityOf(
      [{ name: 'Acme', mentioned: 0, first: 0 }],
      0,
      0,
    );

    expect(headline(empty, volatilityOf(0, 0))).toBeNull();
    expect(headline(visibilityOf([], 0, 0), volatilityOf(0, 0))).toBeNull();
  });
});
