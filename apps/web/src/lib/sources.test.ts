import type { SourcesResponse } from '@tracker/core';
import { describe, expect, it } from 'vitest';
import { engineShare, kindSplit } from './sources.ts';

const kinds = (
  tracked: number,
  community: number,
  video: number,
  reviews: number,
  other: number,
): SourcesResponse['kinds'] => [
  { kind: 'tracked_brand', citations: tracked },
  { kind: 'community', citations: community },
  { kind: 'video', citations: video },
  { kind: 'reviews', citations: reviews },
  { kind: 'other', citations: other },
];

describe('citations by kind of site', () => {
  it('draws "other" and "tracked brand" and lists the rest as counts', () => {
    const split = kindSplit(kinds(261, 0, 1, 0, 187), 449);
    expect(split?.drawn.map((part) => part.label)).toEqual([
      'Other',
      'Tracked brand',
    ]);
    expect(split?.drawn[0]).toMatchObject({
      className: 'sg k1',
      count: '187',
      share: '42%',
    });
    expect(split?.drawn[1]).toMatchObject({
      color: 'k2',
      count: '261',
      share: '58%',
    });
    expect(parseFloat(split?.drawn[1]?.width ?? '')).toBeCloseTo(58.13, 2);
    expect(split?.rest).toBe('Community 0 · Video 1 · Reviews 0');
    expect(split?.restCount).toBe(1);
    expect(split?.restShare).toBe('0.2%');
    expect(split?.few).toBe(true);
  });

  it('says when the kinds it does not draw are more than a few', () => {
    const split = kindSplit(kinds(500, 60, 20, 20, 400), 1000);
    expect(split?.restCount).toBe(100);
    expect(split?.restShare).toBe('10%');
    expect(split?.few).toBe(false);
  });

  it('has nothing to split without citations', () => {
    expect(kindSplit(kinds(0, 0, 0, 0, 0), 0)).toBeNull();
  });
});

describe("an engine's answers that cite a domain", () => {
  it('is a count and a share of the engine’s answers', () => {
    expect(engineShare(23, 100)).toEqual({ text: '23', width: '23.0%' });
    expect(engineShare(0, 24)).toEqual({ text: '0', width: '0.0%' });
  });

  it('is a dash without a bar for an engine with no answers', () => {
    expect(engineShare(0, 0)).toEqual({ text: '–', width: null });
  });

  it('never draws a bar wider than its track', () => {
    expect(engineShare(30, 24).width).toBe('100.0%');
  });
});
