import { describe, expect, it } from 'vitest';
import { EngineError } from '../contracts/engine.ts';
import { createFakeAdapter, failFirst, failRandomly } from './fake.ts';

const signal = () => new AbortController().signal;
const brands = [
  { name: 'Acme', domain: 'acme.example' },
  { name: 'Globex', domain: null },
  { name: 'Initech', domain: 'initech.example' },
  { name: 'Umbrella', domain: 'umbrella.example' },
];

describe('fake engine adapter', () => {
  it('answers with three of the brands and cites their domains', async () => {
    const answer = await createFakeAdapter('openai', { brands }).ask(
      'Which tool is best?',
      { signal: signal() },
    );

    const named = brands.filter((b) => answer.text.includes(b.name));
    expect(named).toHaveLength(3);
    expect(answer.citations.map((c) => c.url)).toEqual([
      ...named.filter((b) => b.domain).map((b) => `https://${b.domain}/`),
      'https://reviews.example/ai-visibility-tools',
    ]);
    expect(answer.model).toBe('fake-openai');
    expect(answer.usage.outputTokens).toBeGreaterThan(0);
    expect(answer.usage.searchCalls).toBe(1);
  });

  it('gives the same answer to the same prompt on a new adapter', async () => {
    const ask = () =>
      createFakeAdapter('google', { brands }).ask('Which tool is best?', {
        signal: signal(),
      });

    expect((await ask()).text).toBe((await ask()).text);
  });

  it('names no brand when it has none', async () => {
    const answer = await createFakeAdapter('anthropic').ask('Hi?', {
      signal: signal(),
    });

    expect(answer.text).toContain('names no product');
    expect(answer.citations).toHaveLength(1);
  });

  it('fails the calls its failure setting chooses', async () => {
    const adapter = createFakeAdapter('perplexity', {
      failure: failFirst(
        2,
        () => new EngineError('retryable', 'busy', { httpStatus: 429 }),
      ),
    });
    const ask = () => adapter.ask('Q?', { signal: signal() });

    await expect(ask()).rejects.toMatchObject({
      kind: 'retryable',
      httpStatus: 429,
    });
    await expect(ask()).rejects.toBeInstanceOf(EngineError);
    await expect(ask()).resolves.toMatchObject({ model: 'fake-perplexity' });
  });

  it('fails at random at the rate it is given', () => {
    const always = failRandomly(1, () => 0.5);
    const never = failRandomly(0, () => 0.5);

    expect(always(1)).toMatchObject({ kind: 'retryable', httpStatus: 503 });
    expect(never(1)).toBeUndefined();
  });

  it('times out when the signal aborts during its delay', async () => {
    const adapter = createFakeAdapter('openai', { delayMs: 10_000 });

    await expect(
      adapter.ask('Q?', { signal: AbortSignal.timeout(20) }),
    ).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('answers after its delay when there is time', async () => {
    const adapter = createFakeAdapter('openai', { delayMs: 20 });

    await expect(
      adapter.ask('Q?', { signal: AbortSignal.timeout(5_000) }),
    ).resolves.toMatchObject({ model: 'fake-openai' });
  });
});
