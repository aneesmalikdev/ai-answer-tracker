// Every number here is counted by hand from the table in testing.ts.

import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sourceKind, sources } from './sources.ts';
import {
  DAY_THREE,
  DAY_TWO,
  rate,
  seedMetricsFixture,
  seedThirdDay,
  type Fixture,
} from './testing.ts';

let t: TestDatabase;
let f: Fixture;

beforeAll(async () => {
  t = await createTestDatabase();
  f = await seedMetricsFixture(t.db);
});
afterAll(async () => {
  await t.drop();
});

const noEngine = (engineId: string) => ({ engineId, answers: 0 });

describe('sources', () => {
  it('counts the citations of every answer', async () => {
    const result = (await sources(t.db, f.projectId, {}))!;

    expect(result.brand).toBeNull();
    expect(result.answers).toBe(11);
    // Answers 1, 3, 5, and 9 cite something.
    expect(result.citedAnswers).toEqual(rate(4, 11));
    expect(result.citations).toBe(8);
    // alpha.example, in answers 1 and 9.
    expect(result.ownSite).toEqual(rate(2, 8));
    expect(result.kinds).toEqual([
      { kind: 'tracked_brand', citations: 2 },
      // reddit.com: twice in answer 1 and once in answer 5.
      { kind: 'community', citations: 3 },
      { kind: 'video', citations: 1 },
      { kind: 'reviews', citations: 1 },
      { kind: 'other', citations: 1 },
    ]);
  });

  it('lists the domains, the one cited by the most answers first', async () => {
    const result = (await sources(t.db, f.projectId, {}))!;

    expect(result.domains).toEqual([
      {
        domain: 'reddit.com',
        kind: 'community',
        brandId: null,
        // Two answers cite it, one of them twice.
        citations: 3,
        answers: rate(2, 11),
        byEngine: [
          { engineId: 'openai', answers: 2 },
          noEngine('anthropic'),
          noEngine('google'),
          noEngine('perplexity'),
        ],
      },
      {
        domain: 'alpha.example',
        kind: 'tracked_brand',
        brandId: f.brand.alpha,
        citations: 2,
        answers: rate(2, 11),
        byEngine: [
          { engineId: 'openai', answers: 2 },
          noEngine('anthropic'),
          noEngine('google'),
          noEngine('perplexity'),
        ],
      },
      // One answer each: in the order of their names.
      {
        domain: 'blog.example',
        kind: 'other',
        brandId: null,
        citations: 1,
        answers: rate(1, 11),
        byEngine: [
          { engineId: 'openai', answers: 1 },
          noEngine('anthropic'),
          noEngine('google'),
          noEngine('perplexity'),
        ],
      },
      {
        domain: 'g2.com',
        kind: 'reviews',
        brandId: null,
        citations: 1,
        answers: rate(1, 11),
        byEngine: [
          noEngine('openai'),
          noEngine('anthropic'),
          { engineId: 'google', answers: 1 },
          noEngine('perplexity'),
        ],
      },
      {
        domain: 'youtube.com',
        kind: 'video',
        brandId: null,
        citations: 1,
        answers: rate(1, 11),
        byEngine: [
          noEngine('openai'),
          noEngine('anthropic'),
          { engineId: 'google', answers: 1 },
          noEngine('perplexity'),
        ],
      },
    ]);
  });

  it('with a brand, counts only the answers that mention it', async () => {
    // Gamma is named in answers 1, 5, 7, 11, and 12; answers 1 and 5 cite.
    const result = (await sources(t.db, f.projectId, {
      brandId: f.brand.gamma,
    }))!;

    expect(result.brand).toEqual({ brandId: f.brand.gamma, name: 'Gamma' });
    expect(result.answers).toBe(5);
    expect(result.citedAnswers).toEqual(rate(2, 5));
    expect(result.citations).toBe(5);
    // Another brand's site is still a tracked brand's site.
    expect(result.ownSite).toEqual(rate(1, 5));
    expect(result.kinds.map((k) => k.citations)).toEqual([1, 3, 0, 0, 1]);
    expect(
      result.domains.map((d) => [d.domain, d.citations, d.answers]),
    ).toEqual([
      ['reddit.com', 3, rate(2, 5)],
      ['alpha.example', 1, rate(1, 5)],
      ['blog.example', 1, rate(1, 5)],
    ]);
  });

  it('keeps to the days asked for', async () => {
    const result = (await sources(t.db, f.projectId, { from: DAY_TWO }))!;

    expect(result.answers).toBe(3);
    expect(result.citedAnswers).toEqual(rate(1, 3));
    expect(result.domains.map((d) => d.domain)).toEqual(['alpha.example']);
  });

  it('keeps to its project', async () => {
    const result = (await sources(t.db, f.otherProjectId, {}))!;

    expect(result.answers).toBe(1);
    expect(result.citations).toBe(1);
    expect(result.domains.map((d) => [d.domain, d.answers])).toEqual([
      ['reddit.com', rate(1, 1)],
    ]);
  });

  it('has empty numbers when nothing is cited', async () => {
    // Delta is named by no answer.
    const result = (await sources(t.db, f.projectId, {
      brandId: f.brand.delta,
    }))!;

    expect(result.answers).toBe(0);
    expect(result.citedAnswers).toEqual(rate(0, 0));
    expect(result.ownSite).toEqual(rate(0, 0));
    expect(result.kinds.map((k) => k.citations)).toEqual([0, 0, 0, 0, 0]);
    expect(result.domains).toEqual([]);
  });

  it('finds no brand of another project, and no brand that does not exist', async () => {
    expect(
      await sources(t.db, f.projectId, { brandId: f.foreignBrandId }),
    ).toBeNull();
    expect(await sources(t.db, f.projectId, { brandId: 999_999 })).toBeNull();
  });
});

describe('sources, with a citation that has no domain', () => {
  let third: TestDatabase;
  let g: Fixture;

  beforeAll(async () => {
    third = await createTestDatabase();
    g = await seedMetricsFixture(third.db);
    await seedThirdDay(third.db, g);
  });
  afterAll(async () => {
    await third.drop();
  });

  it('counts the citation under other, and lists no domain for it', async () => {
    const result = (await sources(third.db, g.projectId, {
      from: DAY_THREE,
    }))!;

    // Answer 14 cites a URL with no domain, and blog.example.
    expect(result.citedAnswers).toEqual(rate(1, 4));
    expect(result.citations).toBe(2);
    expect(result.kinds.map((k) => k.citations)).toEqual([0, 0, 0, 0, 2]);
    expect(
      result.domains.map((d) => [d.domain, d.kind, d.citations, d.answers]),
    ).toEqual([['blog.example', 'other', 1, rate(1, 4)]]);
  });
});

describe('the kind of a domain', () => {
  it('reads the kind from the list of well-known domains', () => {
    expect(sourceKind('reddit.com', null)).toBe('community');
    expect(sourceKind('youtube.com', null)).toBe('video');
    expect(sourceKind('g2.com', null)).toBe('reviews');
    expect(sourceKind('unknown.example', null)).toBe('other');
  });

  it('puts a tracked brand first, whatever the domain is', () => {
    expect(sourceKind('reddit.com', 7)).toBe('tracked_brand');
  });
});
