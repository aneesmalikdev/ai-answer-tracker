import { describe, expect, it } from 'vitest';
import { ENGINE_IDS } from './contracts/engine.ts';
import { estimateCostUsd, findPrice, PRICES, type Price } from './prices.ts';

const price: Price = {
  engineId: 'openai',
  model: 'model-a',
  inputUsdPerMTok: 2,
  outputUsdPerMTok: 10,
  searchUsd: 0.01,
  checkedOn: '2026-12-03',
  sourceUrl: 'https://example.com/pricing',
};

describe('estimateCostUsd', () => {
  it('adds tokens and searches', () => {
    // 20,000 × $2/M + 1,000 × $10/M + 2 × $0.01 = 0.04 + 0.01 + 0.02
    expect(
      estimateCostUsd(price, {
        inputTokens: 20_000,
        outputTokens: 1_000,
        searchCalls: 2,
      }),
    ).toBe(0.07);
  });

  it('counts no searches when the provider reports none', () => {
    expect(estimateCostUsd(price, { inputTokens: 1, outputTokens: 1 })).toBe(
      0.000012,
    );
  });

  it('rounds to the six decimals the column stores', () => {
    expect(estimateCostUsd(price, { inputTokens: 1, outputTokens: 0 })).toBe(
      0.000002,
    );
    expect(
      estimateCostUsd(
        { ...price, inputUsdPerMTok: 0.25 },
        {
          inputTokens: 1,
          outputTokens: 0,
        },
      ),
    ).toBe(0);
  });

  it('uses the long-context prices only above the threshold', () => {
    const long: Price = {
      ...price,
      longContext: {
        aboveInputTokens: 100_000,
        inputUsdPerMTok: 10,
        outputUsdPerMTok: 50,
      },
    };
    const usage = (inputTokens: number) => ({
      inputTokens,
      outputTokens: 1_000,
    });

    // 100,000 × $2/M + 1,000 × $10/M: at the threshold is not above it.
    expect(estimateCostUsd(long, usage(100_000))).toBe(0.21);
    // 100,001 × $10/M + 1,000 × $50/M: output moves to the higher price too.
    expect(estimateCostUsd(long, usage(100_001))).toBe(1.05001);
  });

  describe('with free searches a month', () => {
    const free: Price = { ...price, freeSearchesPerMonth: 5_000 };
    const usage = { inputTokens: 0, outputTokens: 0, searchCalls: 3 };

    it('charges nothing while the month has free searches left', () => {
      expect(estimateCostUsd(free, usage, 0)).toBe(0);
      expect(estimateCostUsd(free, usage, 4_997)).toBe(0);
    });

    it('charges the searches past the free ones', () => {
      expect(estimateCostUsd(free, usage, 4_998)).toBe(0.01);
      expect(estimateCostUsd(free, usage, 5_000)).toBe(0.03);
      expect(estimateCostUsd(free, usage, 9_000)).toBe(0.03);
    });

    it('charges every search when the price has no free allowance', () => {
      expect(estimateCostUsd(price, usage, 0)).toBe(0.03);
    });
  });
});

describe('findPrice', () => {
  const table: Price[] = [
    price,
    { ...price, from: '2027-01-01', inputUsdPerMTok: 4 },
  ];

  it('picks the price in force on the day', () => {
    expect(
      findPrice('openai', 'model-a', new Date('2026-12-31T23:59:59Z'), table)
        ?.inputUsdPerMTok,
    ).toBe(2);
    expect(
      findPrice('openai', 'model-a', new Date('2027-01-01T00:00:00Z'), table)
        ?.inputUsdPerMTok,
    ).toBe(4);
  });

  it('has nothing for a model it does not list', () => {
    expect(findPrice('openai', 'model-b', new Date(), table)).toBeUndefined();
    expect(findPrice('google', 'model-a', new Date(), table)).toBeUndefined();
  });

  it('prices every model in seed/engines.json', async () => {
    const { default: file } = await import('../../../seed/engines.json', {
      with: { type: 'json' },
    });
    for (const engine of file.engines) {
      expect(
        findPrice(engine.id as (typeof ENGINE_IDS)[number], engine.model),
        `${engine.id} ${engine.model}`,
      ).toBeDefined();
    }
  });

  it('has a source and a check date on every entry', () => {
    for (const entry of PRICES) {
      expect(entry.sourceUrl).toMatch(/^https:\/\//);
      expect(entry.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
