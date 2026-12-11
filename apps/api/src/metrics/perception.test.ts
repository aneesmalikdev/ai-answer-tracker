// The numbers of the perception response, counted by hand. The answers are
// those of testing.ts; this file adds what the model stage stored for them:
//
//   answer  engine  stage    readings (sentiment, role, strengths, best for)         other products
//   1       openai  done     Alpha positive top_pick [price, support] "Small teams."  Tidewater
//                            Beta  mixed    recommended [price] "agencies"
//                            Gamma negative cautioned "."
//   2       openai  done     Beta  positive top_pick [features] "Small teams"
//                            Alpha neutral  mentioned " small  teams "
//   3       google  done     Alpha positive recommended [price] "agencies"            Tide Water, delta
//                            Beta  neutral  mentioned "writers"
//   4       google  failed
//   5       openai  done     Gamma positive top_pick [coverage]                       Nimbus, Delta
//                            Alpha negative cautioned "Small teams."
//   6       openai  done     (names no tracked brand)                                 Tidewater, Nimbus, ALFA
//   7 to 12         waiting
//
// So 5 of the 11 answers are read, 1 failed, and 5 wait; 9 of the 17 mentions
// have a reading. Delta is a tracked brand and Alfa an alias of Alpha: answers
// read before a brand was tracked can still hold it as another product.

import {
  OTHER_PRODUCT_LIMIT,
  PerceptionResponseSchema,
  type MentionRole,
  type Sentiment,
  type Strength,
} from '@tracker/core';
import {
  analyses,
  ignoredProducts,
  mentionAnalyses,
  otherProducts,
} from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { perception } from './perception.ts';
import {
  DAY_ONE,
  DAY_THREE,
  DAY_TWO,
  rate,
  seedMetricsFixture,
  type Fixture,
} from './testing.ts';

let t: TestDatabase;
let f: Fixture;

/** A product the model stage stored for an answer, with its name key. */
const other = (answer: number, position: number, name: string) => ({
  responseId: f.answer[answer]!,
  position,
  name,
  nameKey: name.toLowerCase().replace(/[^a-z0-9]/g, ''),
});

const counts = <K extends string>(
  keys: readonly K[],
  some: Partial<Record<K, number>>,
) =>
  Object.fromEntries(keys.map((key) => [key, some[key] ?? 0])) as Record<
    K,
    number
  >;
const sentiment = (some: Partial<Record<Sentiment, number>>) =>
  counts(['positive', 'neutral', 'mixed', 'negative'], some);
const roles = (some: Partial<Record<MentionRole, number>>) =>
  counts(['top_pick', 'recommended', 'mentioned', 'cautioned'], some);

beforeAll(async () => {
  t = await createTestDatabase();
  f = await seedMetricsFixture(t.db);

  const done = (
    answer: number,
    model: string,
    latencyMs: number,
    costUsd: number | null,
  ) => ({
    responseId: f.answer[answer]!,
    status: 'done' as const,
    analysisVersion: 1,
    provider: 'fake',
    model,
    latencyMs,
    costUsd,
  });
  await t.db.insert(analyses).values([
    done(1, 'reader-a', 1000, 0.002),
    done(2, 'reader-a', 2000, 0.004),
    done(3, 'reader-b', 3000, null),
    done(5, 'reader-a', 4000, null),
    done(6, 'reader-a', 5000, null),
    {
      responseId: f.answer[4]!,
      status: 'failed',
      analysisVersion: 1,
      provider: 'fake',
      errorMessage: 'gave up',
    },
  ]);

  const reading = (
    answer: number,
    brandId: number,
    s: Sentiment,
    role: MentionRole,
    strengths: Strength[] = [],
    bestFor: string | null = null,
  ) => ({
    responseId: f.answer[answer]!,
    brandId,
    sentiment: s,
    role,
    strengths,
    bestFor,
  });
  const { alpha, beta, gamma } = f.brand;
  await t.db
    .insert(mentionAnalyses)
    .values([
      reading(
        1,
        alpha,
        'positive',
        'top_pick',
        ['price', 'support'],
        'Small teams.',
      ),
      reading(1, beta, 'mixed', 'recommended', ['price'], 'agencies'),
      reading(1, gamma, 'negative', 'cautioned', [], '.'),
      reading(2, beta, 'positive', 'top_pick', ['features'], 'Small teams'),
      reading(2, alpha, 'neutral', 'mentioned', [], ' small  teams '),
      reading(3, alpha, 'positive', 'recommended', ['price'], 'agencies'),
      reading(3, beta, 'neutral', 'mentioned', [], 'writers'),
      reading(5, gamma, 'positive', 'top_pick', ['coverage']),
      reading(5, alpha, 'negative', 'cautioned', [], 'Small teams.'),
    ]);

  await t.db
    .insert(otherProducts)
    .values([
      other(1, 1, 'Tidewater'),
      other(3, 1, 'Tide Water'),
      other(3, 2, 'delta'),
      other(5, 1, 'Nimbus'),
      other(5, 2, 'Delta'),
      other(6, 1, 'Tidewater'),
      other(6, 2, 'Nimbus'),
      other(6, 3, 'ALFA'),
    ]);
});
afterAll(() => t.drop());

describe('perception', () => {
  it('counts how the model stage is doing', async () => {
    const body = PerceptionResponseSchema.parse(
      await perception(t.db, f.projectId, {}),
    );

    expect(body.coverage).toEqual(rate(5, 11));
    expect(body.stage).toEqual({
      analysed: 5,
      failed: 1,
      waiting: 5,
      // reader-a read four answers and reader-b one.
      models: ['reader-a', 'reader-b'],
      latencyMs: { p50: 3000, p95: 4800, n: 5 },
      // Two answers have a cost: (0.002 + 0.004) / 2 * 1000.
      costPer1000Usd: { value: expect.closeTo(3), n: 2 },
    });
  });

  it("adds up every reading, and each brand's own", async () => {
    const body = await perception(t.db, f.projectId, {});

    expect(body.overall).toEqual({
      mentions: 17,
      analysed: 9,
      sentiment: sentiment({ positive: 4, neutral: 2, mixed: 1, negative: 2 }),
      roles: roles({ top_pick: 3, recommended: 2, mentioned: 2, cautioned: 2 }),
      netSentiment: { value: 2 / 9, n: 9 },
      recommendedRate: rate(5, 9),
    });

    // Most mentioned first: Alpha and Beta have 6 mentions, Gamma 5, Delta 0.
    expect(body.brands.map((brand) => brand.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Delta',
    ]);
    const [alpha, beta, gamma, delta] = body.brands;
    expect(alpha!.overall).toEqual({
      mentions: 6,
      analysed: 4,
      sentiment: sentiment({ positive: 2, neutral: 1, negative: 1 }),
      roles: roles({ top_pick: 1, recommended: 1, mentioned: 1, cautioned: 1 }),
      netSentiment: { value: 0.25, n: 4 },
      recommendedRate: rate(2, 4),
    });
    expect(beta!.overall).toMatchObject({
      mentions: 6,
      // Answer 4 names Beta, but the stage failed on it.
      analysed: 3,
      sentiment: sentiment({ positive: 1, neutral: 1, mixed: 1 }),
      netSentiment: { value: 1 / 3, n: 3 },
    });
    expect(gamma!.overall).toMatchObject({
      mentions: 5,
      analysed: 2,
      sentiment: sentiment({ positive: 1, negative: 1 }),
      netSentiment: { value: 0, n: 2 },
      recommendedRate: rate(1, 2),
    });
    expect(delta!.overall).toEqual({
      mentions: 0,
      analysed: 0,
      sentiment: sentiment({}),
      roles: roles({}),
      netSentiment: { value: null, n: 0 },
      recommendedRate: rate(0, 0),
    });
  });

  it('splits a brand by engine, one entry per engine', async () => {
    const body = await perception(t.db, f.projectId, {});
    const alpha = body.brands[0]!;

    expect(alpha.byEngine.map((engine) => engine.engineId)).toEqual(
      body.engines.map((engine) => engine.id),
    );
    const of = (id: string) => alpha.byEngine.find((e) => e.engineId === id)!;
    // openai names Alpha in answers 1, 2, 5, and 9; the first three are read.
    expect(of('openai')).toMatchObject({
      mentions: 4,
      analysed: 3,
      sentiment: sentiment({ positive: 1, neutral: 1, negative: 1 }),
    });
    // google names Alpha in answers 3 and 12; only 3 is read.
    expect(of('google')).toMatchObject({
      mentions: 2,
      analysed: 1,
      sentiment: sentiment({ positive: 1 }),
    });
    expect(of('anthropic')).toMatchObject({ mentions: 0, analysed: 0 });
  });

  it('lists strengths and best-for phrases, most frequent first', async () => {
    const body = await perception(t.db, f.projectId, {});
    const [alpha, beta, gamma, delta] = body.brands;

    expect(alpha!.strengths).toEqual([
      { strength: 'price', mentions: 2 },
      { strength: 'support', mentions: 1 },
    ]);
    expect(beta!.strengths).toEqual([
      { strength: 'features', mentions: 1 },
      { strength: 'price', mentions: 1 },
    ]);
    expect(gamma!.strengths).toEqual([{ strength: 'coverage', mentions: 1 }]);
    expect(delta!.strengths).toEqual([]);
  });

  it('counts a best-for phrase once, however it is written', async () => {
    const body = await perception(t.db, f.projectId, {});
    const [alpha, , gamma, delta] = body.brands;

    expect(alpha!.bestFor).toEqual([
      // Answers 1, 2, and 5. Answer 2 writes it in lower case, with other
      // spaces and no full stop; the spelling of the other two is shown.
      { phrase: 'Small teams.', mentions: 3 },
      { phrase: 'agencies', mentions: 1 },
    ]);
    // A phrase that is only a full stop is no phrase.
    expect(gamma!.bestFor).toEqual([]);
    expect(delta!.bestFor).toEqual([]);
  });

  it('orders phrases with the same count by the newest answer, not the alphabet', async () => {
    const body = await perception(t.db, f.projectId, {});
    const beta = body.brands[1]!;

    // One mention each, from answers 3, 2, and 1.
    expect(beta.bestFor).toEqual([
      { phrase: 'writers', mentions: 1 },
      { phrase: 'Small teams', mentions: 1 },
      { phrase: 'agencies', mentions: 1 },
    ]);
  });

  it('lists the products that are not tracked, one per product', async () => {
    const body = await perception(t.db, f.projectId, {});

    const engineCounts = (name: string) =>
      Object.fromEntries(
        body.others
          .find((other) => other.name === name)!
          .byEngine.map((engine) => [engine.engineId, engine.answers]),
      );
    expect(body.others.map((other) => [other.name, other.answers])).toEqual([
      // "Tidewater" twice and "Tide Water" once: one product, the common spelling.
      ['Tidewater', rate(3, 5)],
      ['Nimbus', rate(2, 5)],
      // "Delta" and "ALFA" are a tracked brand and an alias of one: left out.
    ]);
    expect(engineCounts('Tidewater')).toEqual({
      openai: 2,
      anthropic: 0,
      google: 1,
      perplexity: 0,
    });
    expect(engineCounts('Nimbus')).toMatchObject({ openai: 2, google: 0 });
  });

  it('says where each untracked product stands against the promotion rule', async () => {
    // The rule looks at the last 14 days from now, not at the days asked for.
    const body = await perception(
      t.db,
      f.projectId,
      { from: DAY_ONE, to: DAY_ONE },
      () => new Date(`${DAY_THREE}T12:00:00Z`),
    );
    expect(body.promotion).toEqual({
      minShare: 0.03,
      minAnswers: 10,
      windowDays: 14,
      sample: 5,
      // The larger of 10 answers and 3% of 5.
      line: 10,
      maxPerRun: 5,
    });
    const whole = await perception(
      t.db,
      f.projectId,
      {},
      () => new Date(`${DAY_THREE}T12:00:00Z`),
    );
    expect(
      whole.others.map((other) => [other.name, other.windowAnswers]),
    ).toEqual([
      ['Tidewater', 3],
      ['Nimbus', 2],
    ]);
    // Both are under the line, so the next run does nothing with them.
    expect(whole.others.map((other) => other.nextRun)).toEqual([null, null]);

    // A year later the window holds no answer: nothing to count.
    const later = await perception(
      t.db,
      f.projectId,
      {},
      () => new Date('2027-12-10T12:00:00Z'),
    );
    expect(later.promotion.sample).toBe(0);
    expect(later.promotion.line).toBe(10);
    expect(later.others.map((other) => other.windowAnswers)).toEqual([
      null,
      null,
    ]);
  });

  it('leaves out ignored products, and a name that holds a tracked brand', async () => {
    await t.db
      .insert(ignoredProducts)
      .values({ projectId: f.projectId, name: 'Nimbus', nameKey: 'nimbus' });
    // Stored before Alpha was tracked, under a longer name than the brand's.
    const [longer] = await t.db
      .insert(otherProducts)
      .values({
        responseId: f.answer[2]!,
        position: 1,
        name: 'Alpha Watcher',
        nameKey: 'alphawatcher',
      })
      .returning({ id: otherProducts.id });
    try {
      const body = await perception(t.db, f.projectId, {});

      expect(body.others.map((other) => other.name)).toEqual(['Tidewater']);
    } finally {
      await t.db.delete(ignoredProducts);
      await t.db.delete(otherProducts).where(eq(otherProducts.id, longer!.id));
    }
  });

  it('leaves out an ignored product under another spelling', async () => {
    await t.db.insert(ignoredProducts).values({
      projectId: f.projectId,
      name: 'Tidewater',
      nameKey: 'tidewater',
    });
    // "Tide Water" now leads, 3 to 2. The parser does not find "Tidewater" in
    // it; the name key does.
    const added = await t.db
      .insert(otherProducts)
      .values([other(2, 2, 'Tide Water'), other(5, 3, 'Tide Water')])
      .returning({ id: otherProducts.id });
    try {
      const body = await perception(t.db, f.projectId, {});

      expect(body.others.map((product) => product.name)).toEqual(['Nimbus']);
    } finally {
      await t.db.delete(ignoredProducts);
      await t.db.delete(otherProducts).where(
        inArray(
          otherProducts.id,
          added.map((row) => row.id),
        ),
      );
    }
  });

  it('fills the list to its limit after the left-out names', async () => {
    // 60 products in one answer each, and "Alpha Watcher" in two answers: it
    // ranks second and the parser leaves it out.
    const extras = Array.from(
      { length: 60 },
      (_, i) => `Extra ${String(i + 1).padStart(2, '0')}`,
    );
    const added = await t.db
      .insert(otherProducts)
      .values([
        other(1, 9, 'Alpha Watcher'),
        other(2, 9, 'Alpha Watcher'),
        ...extras.map((name, i) => other(2, 10 + i, name)),
      ])
      .returning({ id: otherProducts.id });
    try {
      const body = await perception(t.db, f.projectId, {});

      expect(body.others).toHaveLength(OTHER_PRODUCT_LIMIT);
      expect(body.others.map((product) => product.name)).toEqual([
        'Tidewater',
        'Nimbus',
        ...extras.slice(0, OTHER_PRODUCT_LIMIT - 2),
      ]);
    } finally {
      await t.db.delete(otherProducts).where(
        inArray(
          otherProducts.id,
          added.map((row) => row.id),
        ),
      );
    }
  });

  it('keeps to the days asked for', async () => {
    const first = await perception(t.db, f.projectId, { to: DAY_ONE });
    // Day one holds answers 1 to 8, and every reading.
    expect(first.coverage).toEqual(rate(5, 8));
    expect(first.overall).toMatchObject({ mentions: 11, analysed: 9 });

    const second = await perception(t.db, f.projectId, { from: DAY_TWO });
    expect(second.coverage).toEqual(rate(0, 3));
    expect(second.stage).toMatchObject({ analysed: 0, failed: 0, waiting: 3 });
    expect(second.overall).toMatchObject({ mentions: 6, analysed: 0 });
    expect(second.others).toEqual([]);
  });

  it('keeps to its project', async () => {
    const body = await perception(t.db, f.otherProjectId, {});

    expect(body.coverage).toEqual(rate(0, 1));
    expect(body.overall).toMatchObject({ mentions: 1, analysed: 0 });
    expect(body.others).toEqual([]);
  });

  it('does not count a reading whose mention is gone', async () => {
    // A reading of Delta in answer 1, which does not name Delta.
    await t.db.insert(mentionAnalyses).values({
      responseId: f.answer[1]!,
      brandId: f.brand.delta,
      sentiment: 'positive',
      role: 'top_pick',
    });

    const body = await perception(t.db, f.projectId, {});

    expect(body.overall.analysed).toBe(9);
    expect(body.brands.at(-1)!.overall.analysed).toBe(0);
  });
});
