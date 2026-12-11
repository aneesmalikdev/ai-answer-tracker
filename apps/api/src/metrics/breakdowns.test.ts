// Every number here is counted by hand from the table in testing.ts.

import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  brandDetail,
  coMentions,
  engineProfiles,
  promptsMatrix,
} from './breakdowns.ts';
import { visibility } from './queries.ts';
import {
  DAY_ONE,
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

describe('visibility, the numbers added to each brand', () => {
  it('measures share of voice, the top three, and the cited rate', async () => {
    const { brands } = await visibility(t.db, f.projectId, {});

    expect(
      brands.map((b) => [
        b.name,
        b.overall.shareOfVoice,
        b.overall.topThreeRate,
        b.overall.citedRate,
      ]),
    ).toEqual([
      // 17 mentions in all. Alpha's site is cited by answers 1 and 9.
      ['Alpha', rate(6, 17), rate(6, 6), rate(2, 6)],
      ['Beta', rate(6, 17), rate(6, 6), rate(0, 6)],
      ['Gamma', rate(5, 17), rate(5, 5), rate(0, 5)],
      ['Delta', rate(0, 17), rate(0, 0), rate(0, 0)],
    ]);
  });

  it('measures share of voice inside one engine and one day', async () => {
    const { brands } = await visibility(t.db, f.projectId, {});
    const alpha = brands.find((b) => b.brandId === f.brand.alpha)!;

    // openai names brands 10 times and google 7 times.
    expect(alpha.byEngine.map((e) => [e.engineId, e.shareOfVoice])).toEqual([
      ['openai', rate(4, 10)],
      ['anthropic', rate(0, 0)],
      ['google', rate(2, 7)],
      ['perplexity', rate(0, 0)],
    ]);
    // 11 mentions on the first day and 6 on the second.
    expect(alpha.byDay.map((d) => [d.day, d.shareOfVoice])).toEqual([
      [DAY_ONE, rate(4, 11)],
      [DAY_TWO, rate(2, 6)],
    ]);
  });

  it('counts the third position as inside the top three', async () => {
    // Only the second day: Beta is named first once and third once.
    const { brands } = await visibility(t.db, f.projectId, { from: DAY_TWO });
    const beta = brands.find((b) => b.brandId === f.brand.beta)!;

    expect(beta.overall.topThreeRate).toEqual(rate(2, 2));
    expect(beta.overall.averagePosition).toEqual({ value: 2, n: 2 });
  });
});

describe('the brand × prompt matrix', () => {
  it('lists the brands as visibility orders them, and the prompts that were asked', async () => {
    const result = await promptsMatrix(t.db, f.projectId, {});

    // Alpha and Beta are both named in 6 answers: name order decides.
    expect(result.brands).toEqual([
      { brandId: f.brand.alpha, name: 'Alpha' },
      { brandId: f.brand.beta, name: 'Beta' },
      { brandId: f.brand.gamma, name: 'Gamma' },
      { brandId: f.brand.delta, name: 'Delta' },
    ]);
    // Prompt three has no answer, so it has no row.
    expect(result.prompts.map((p) => [p.promptId, p.text, p.answers])).toEqual([
      [f.prompt.one, 'Prompt one?', 5],
      [f.prompt.two, 'Prompt two?', 6],
    ]);
  });

  it('fills one cell per brand', async () => {
    const { prompts } = await promptsMatrix(t.db, f.projectId, {});

    expect(prompts[0]?.cells).toEqual([
      {
        brandId: f.brand.alpha,
        mentionRate: rate(4, 5),
        // Positions 1, 2, 1, 1.
        averagePosition: { value: 1.25, n: 4 },
        firstPlace: 3,
      },
      {
        brandId: f.brand.beta,
        mentionRate: rate(4, 5),
        // Positions 2, 1, 2, 1.
        averagePosition: { value: 1.5, n: 4 },
        firstPlace: 2,
      },
      {
        brandId: f.brand.gamma,
        mentionRate: rate(1, 5),
        averagePosition: { value: 3, n: 1 },
        firstPlace: 0,
      },
      {
        brandId: f.brand.delta,
        mentionRate: rate(0, 5),
        averagePosition: { value: null, n: 0 },
        firstPlace: 0,
      },
    ]);
    expect(prompts[0]?.brandsPerAnswer).toEqual({ value: 9 / 5, n: 5 });
    // Two of the six answers to prompt two name no brand.
    expect(prompts[1]?.brandsPerAnswer).toEqual({ value: 8 / 6, n: 6 });
  });

  it('names the leader: the most answers, then the lower position', async () => {
    const { prompts } = await promptsMatrix(t.db, f.projectId, {});

    // Alpha and Beta are both in 4 answers to prompt one; Alpha is named
    // earlier on average.
    expect(prompts[0]?.leader).toEqual({
      brandId: f.brand.alpha,
      name: 'Alpha',
      mentionRate: rate(4, 5),
    });
    expect(prompts[1]?.leader).toEqual({
      brandId: f.brand.gamma,
      name: 'Gamma',
      mentionRate: rate(4, 6),
    });
  });

  it('breaks a tie in answers and position by name', async () => {
    // The second day, prompt two: Beta at 1 and 3, Gamma at 2 and 2.
    const { prompts } = await promptsMatrix(t.db, f.projectId, {
      from: DAY_TWO,
    });
    const two = prompts.find((p) => p.promptId === f.prompt.two)!;

    expect(two.cells[1]?.averagePosition).toEqual({ value: 2, n: 2 });
    expect(two.cells[2]?.averagePosition).toEqual({ value: 2, n: 2 });
    expect(two.leader?.name).toBe('Beta');
  });

  it('names the leader inside each engine', async () => {
    const { prompts } = await promptsMatrix(t.db, f.projectId, {});

    // google answers prompt one with [Alpha, Beta] and [Beta].
    expect(prompts[0]?.byEngine).toEqual([
      { engineId: 'openai', answers: 3, leaderBrandId: f.brand.alpha },
      { engineId: 'anthropic', answers: 0, leaderBrandId: null },
      { engineId: 'google', answers: 2, leaderBrandId: f.brand.beta },
      { engineId: 'perplexity', answers: 0, leaderBrandId: null },
    ]);
  });

  it('keeps to its project and to the days asked for', async () => {
    const other = await promptsMatrix(t.db, f.otherProjectId, {});
    expect(other.brands).toEqual([
      { brandId: f.foreignBrandId, name: 'Foreign' },
    ]);
    expect(other.prompts.map((p) => [p.text, p.answers])).toEqual([
      ['Elsewhere?', 1],
    ]);

    const before = await promptsMatrix(t.db, f.projectId, { to: '2026-12-01' });
    expect(before.prompts).toEqual([]);
    expect(before.brands).toHaveLength(4);
  });
});

describe('the engines', () => {
  it('describes the answers of each engine', async () => {
    const { byEngine } = await engineProfiles(t.db, f.projectId, {});

    expect(byEngine[0]).toEqual({
      engineId: 'openai',
      answers: 6,
      brandsPerAnswer: { value: 10 / 6, n: 6 },
      // Answer 1 has four citations, answers 5 and 9 one each.
      citationsPerAnswer: { value: 1, n: 6 },
      citedAnswerRate: rate(3, 6),
      ownSiteCitationRate: rate(2, 6),
      // One answer of 40 characters and five of 10.
      answerLength: { value: 15, n: 6 },
      // Two answers report a search count: 2 and 4.
      searchCalls: { value: 3, n: 2 },
    });
    expect(byEngine[2]).toEqual({
      engineId: 'google',
      // The answer that is not parsed yet does not count.
      answers: 5,
      brandsPerAnswer: { value: 7 / 5, n: 5 },
      citationsPerAnswer: { value: 2 / 5, n: 5 },
      citedAnswerRate: rate(1, 5),
      ownSiteCitationRate: rate(0, 2),
      answerLength: { value: 10, n: 5 },
      searchCalls: { value: null, n: 0 },
    });
    expect(byEngine[1]).toEqual({
      engineId: 'anthropic',
      answers: 0,
      brandsPerAnswer: { value: null, n: 0 },
      citationsPerAnswer: { value: null, n: 0 },
      citedAnswerRate: rate(0, 0),
      ownSiteCitationRate: rate(0, 0),
      answerLength: { value: null, n: 0 },
      searchCalls: { value: null, n: 0 },
    });
  });

  it('pairs the answers two engines gave to the same prompt, run, and sample', async () => {
    const { agreement } = await engineProfiles(t.db, f.projectId, {});

    expect(agreement.map((a) => a.engines)).toEqual([
      ['openai', 'anthropic'],
      ['openai', 'google'],
      ['openai', 'perplexity'],
      ['anthropic', 'google'],
      ['anthropic', 'perplexity'],
      ['google', 'perplexity'],
    ]);
    // Five pairs: answers 1+3 (2/3), 2+4 (1/2), 5+7 (1/2), 6+8 (both name no
    // brand: 1), and 11+12 (2/3). Answer 9 has no partner, because google's
    // answer to it is not parsed. Only 11+12 start with different brands.
    const pair = agreement[1]!;
    expect(pair.setSimilarity.n).toBe(5);
    expect(pair.setSimilarity.value).toBeCloseTo(
      (2 / 3 + 0.5 + 0.5 + 1 + 2 / 3) / 5,
    );
    expect(pair.sameFirstBrand).toEqual(rate(4, 5));
  });

  it('has no pair for an engine with no answers', async () => {
    const { agreement } = await engineProfiles(t.db, f.projectId, {});

    expect(agreement[0]).toEqual({
      engines: ['openai', 'anthropic'],
      setSimilarity: { value: null, n: 0 },
      sameFirstBrand: rate(0, 0),
    });
  });

  it('does not pair answers of different samples or runs', async () => {
    // The second day has one pair only: answers 11 and 12.
    const { agreement } = await engineProfiles(t.db, f.projectId, {
      from: DAY_TWO,
    });

    expect(agreement[1]?.setSimilarity).toEqual({ value: 2 / 3, n: 1 });
    expect(agreement[1]?.sameFirstBrand).toEqual(rate(0, 1));
  });
});

describe('co-mentions', () => {
  it('counts the answers that name two brands together', async () => {
    const { brand } = f;
    const result = await coMentions(t.db, f.projectId, {});

    expect(result.brands).toEqual([
      { brandId: brand.alpha, name: 'Alpha', answers: 6 },
      { brandId: brand.beta, name: 'Beta', answers: 6 },
      { brandId: brand.gamma, name: 'Gamma', answers: 5 },
      { brandId: brand.delta, name: 'Delta', answers: 0 },
    ]);
    expect(result.pairs).toEqual([
      // Answers 1, 2, 3, and 12; 8 answers name Alpha or Beta.
      {
        brandIds: [brand.alpha, brand.beta],
        together: 4,
        similarity: rate(4, 8),
      },
      // Answers 1, 5, and 12.
      {
        brandIds: [brand.alpha, brand.gamma],
        together: 3,
        similarity: rate(3, 8),
      },
      // Answers 1, 11, and 12.
      {
        brandIds: [brand.beta, brand.gamma],
        together: 3,
        similarity: rate(3, 8),
      },
    ]);
  });

  it('counts inside the days asked for, and lists no pair nobody names', async () => {
    // The first day only. Delta is named by no answer, so it is in no pair.
    const result = await coMentions(t.db, f.projectId, { to: DAY_ONE });

    expect(result.pairs.map((p) => [p.brandIds, p.together])).toEqual([
      [[f.brand.alpha, f.brand.beta], 3],
      [[f.brand.alpha, f.brand.gamma], 2],
      [[f.brand.beta, f.brand.gamma], 1],
    ]);
  });

  it('keeps to its project', async () => {
    const result = await coMentions(t.db, f.otherProjectId, {});

    expect(result.brands).toEqual([
      { brandId: f.foreignBrandId, name: 'Foreign', answers: 1 },
    ]);
    expect(result.pairs).toEqual([]);
  });
});

describe('one brand', () => {
  it('describes the brand and its place', async () => {
    const alpha = (await brandDetail(t.db, f.projectId, f.brand.alpha, {}))!;

    expect(alpha.brand).toEqual({
      brandId: f.brand.alpha,
      name: 'Alpha',
      domain: 'alpha.example',
      aliases: ['Alfa'],
    });
    // Alpha and Beta share the first place with 6 answers each.
    expect(alpha.rank).toEqual({ place: 1, of: 4 });
    expect(alpha.overall).toEqual({
      mentionRate: rate(6, 11),
      // Positions 1, 2, 1, 2, 1, 1.
      averagePosition: { value: 8 / 6, n: 6 },
      // 9 answers name a brand.
      firstPlaceShare: rate(4, 9),
      shareOfVoice: rate(6, 17),
      topThreeRate: rate(6, 6),
      citedRate: rate(2, 6),
    });
    expect(alpha.byEngine.map((e) => [e.engineId, e.mentionRate])).toEqual([
      ['openai', rate(4, 6)],
      ['anthropic', rate(0, 0)],
      ['google', rate(2, 5)],
      ['perplexity', rate(0, 0)],
    ]);
  });

  it('ranks brands with the same count in the same place', async () => {
    const place = async (brandId: number) =>
      (await brandDetail(t.db, f.projectId, brandId, {}))!.rank;

    expect(await place(f.brand.beta)).toEqual({ place: 1, of: 4 });
    expect(await place(f.brand.gamma)).toEqual({ place: 3, of: 4 });
    // Never mentioned: no place.
    expect(await place(f.brand.delta)).toEqual({ place: null, of: 4 });
  });

  it('splits the brand by day, and each day by engine', async () => {
    const alpha = (await brandDetail(t.db, f.projectId, f.brand.alpha, {}))!;

    expect(
      alpha.byDay.map((d) => [d.day, d.answers, d.mentionRate, d.byEngine]),
    ).toEqual([
      [
        DAY_ONE,
        8,
        rate(4, 8),
        [
          { engineId: 'openai', mentionRate: rate(3, 4) },
          { engineId: 'anthropic', mentionRate: rate(0, 0) },
          { engineId: 'google', mentionRate: rate(1, 4) },
          { engineId: 'perplexity', mentionRate: rate(0, 0) },
        ],
      ],
      [
        DAY_TWO,
        3,
        rate(2, 3),
        [
          { engineId: 'openai', mentionRate: rate(1, 2) },
          { engineId: 'anthropic', mentionRate: rate(0, 0) },
          { engineId: 'google', mentionRate: rate(1, 1) },
          { engineId: 'perplexity', mentionRate: rate(0, 0) },
        ],
      ],
    ]);
  });

  it('counts how often the brand had each position', async () => {
    const alpha = (await brandDetail(t.db, f.projectId, f.brand.alpha, {}))!;
    expect(alpha.positions).toEqual([
      { position: 1, answers: 4 },
      { position: 2, answers: 2 },
    ]);

    // The second day: Beta is first once and third once, and never second.
    const beta = (await brandDetail(t.db, f.projectId, f.brand.beta, {
      from: DAY_TWO,
    }))!;
    expect(beta.positions).toEqual([
      { position: 1, answers: 1 },
      { position: 2, answers: 0 },
      { position: 3, answers: 1 },
    ]);

    const delta = (await brandDetail(t.db, f.projectId, f.brand.delta, {}))!;
    expect(delta.positions).toEqual([]);
  });

  it("lists the prompts, the brand's best one first", async () => {
    const gamma = (await brandDetail(t.db, f.projectId, f.brand.gamma, {}))!;

    expect(gamma.prompts).toEqual([
      {
        promptId: f.prompt.two,
        text: 'Prompt two?',
        mentionRate: rate(4, 6),
        // Positions 1, 1, 2, 2.
        averagePosition: { value: 1.5, n: 4 },
        firstPlace: 2,
        leaderBrandId: f.brand.gamma,
      },
      {
        promptId: f.prompt.one,
        text: 'Prompt one?',
        mentionRate: rate(1, 5),
        averagePosition: { value: 3, n: 1 },
        firstPlace: 0,
        leaderBrandId: f.brand.alpha,
      },
    ]);
  });

  it('lists the brands named in the same answers', async () => {
    const alpha = (await brandDetail(t.db, f.projectId, f.brand.alpha, {}))!;

    // Of Alpha's 6 answers, 4 also name Beta and 3 also name Gamma.
    expect(alpha.together).toEqual([
      { brandId: f.brand.beta, name: 'Beta', rate: rate(4, 6) },
      { brandId: f.brand.gamma, name: 'Gamma', rate: rate(3, 6) },
    ]);
  });

  it('shows the newest mentions first', async () => {
    const alpha = (await brandDetail(t.db, f.projectId, f.brand.alpha, {}))!;
    const { answer } = f;

    expect(
      alpha.examples.map((e) => [
        e.responseId,
        e.engineId,
        e.promptId,
        e.day,
        e.position,
      ]),
    ).toEqual([
      [answer[12], 'google', f.prompt.two, DAY_TWO, 1],
      [answer[9], 'openai', f.prompt.one, DAY_TWO, 1],
      [answer[5], 'openai', f.prompt.two, DAY_ONE, 2],
      [answer[3], 'google', f.prompt.one, DAY_ONE, 1],
      [answer[2], 'openai', f.prompt.one, DAY_ONE, 2],
      [answer[1], 'openai', f.prompt.one, DAY_ONE, 1],
    ]);
    expect(alpha.examples[0]?.snippet).toBe(
      `Sentence ${answer[12]} about brand ${f.brand.alpha}.`,
    );
  });

  it('has empty numbers for a brand no answer names', async () => {
    const delta = (await brandDetail(t.db, f.projectId, f.brand.delta, {}))!;

    expect(delta.overall.mentionRate).toEqual(rate(0, 11));
    expect(delta.together).toEqual([]);
    expect(delta.examples).toEqual([]);
    expect(delta.prompts.map((p) => p.mentionRate)).toEqual([
      rate(0, 5),
      rate(0, 6),
    ]);
  });

  it('finds no brand of another project, and no brand that does not exist', async () => {
    expect(
      await brandDetail(t.db, f.projectId, f.foreignBrandId, {}),
    ).toBeNull();
    expect(
      await brandDetail(t.db, f.otherProjectId, f.brand.alpha, {}),
    ).toBeNull();
    expect(await brandDetail(t.db, f.projectId, 999_999, {})).toBeNull();
  });
});

describe('one brand, when the prompts have different numbers of answers', () => {
  let uneven: TestDatabase;
  let g: Fixture;

  beforeAll(async () => {
    uneven = await createTestDatabase();
    g = await seedMetricsFixture(uneven.db);
    await seedThirdDay(uneven.db, g);
  });
  afterAll(async () => {
    await uneven.drop();
  });

  it('puts the prompt with the higher mention rate first, not the one with more mentions', async () => {
    const alpha = (await brandDetail(uneven.db, g.projectId, g.brand.alpha, {
      from: DAY_THREE,
    }))!;

    expect(
      alpha.prompts.map((p) => [p.promptId, p.mentionRate, p.averagePosition]),
    ).toEqual([
      // Answer 13 names Alpha: 1 of 1.
      [g.prompt.one, rate(1, 1), { value: 1, n: 1 }],
      // Answers 14 and 15 name Alpha, first and second; answer 16 does not.
      [g.prompt.two, rate(2, 3), { value: 1.5, n: 2 }],
    ]);
  });

  it('orders prompts with the same rate by average position', async () => {
    const beta = (await brandDetail(uneven.db, g.projectId, g.brand.beta, {
      from: DAY_THREE,
    }))!;

    expect(
      beta.prompts.map((p) => [p.promptId, p.mentionRate, p.averagePosition]),
    ).toEqual([
      // Second, first, and first in answers 14, 15, and 16.
      [g.prompt.two, rate(3, 3), { value: 4 / 3, n: 3 }],
      // Second in answer 13.
      [g.prompt.one, rate(1, 1), { value: 2, n: 1 }],
    ]);
  });
});
