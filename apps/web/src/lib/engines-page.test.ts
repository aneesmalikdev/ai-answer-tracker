import type { EngineId } from '@tracker/core';
import { describe, expect, it } from 'vitest';
import { listing, mostCitations, thinEnginesNotice } from './engines-page.ts';

const answers = (
  openai: number,
  anthropic: number,
  google: number,
  pplx = 100,
) =>
  (
    [
      ['openai', openai],
      ['anthropic', anthropic],
      ['google', google],
      ['perplexity', pplx],
    ] as [EngineId, number][]
  ).map(([engineId, n]) => ({ engineId, answers: n }));

describe('a list in words', () => {
  it('joins the last two with "and"', () => {
    expect(listing([])).toBe('');
    expect(listing(['a'])).toBe('a');
    expect(listing(['a', 'b'])).toBe('a and b');
    expect(listing(['a', 'b', 'c'])).toBe('a, b and c');
  });
});

describe('the notice about engines with few answers', () => {
  it('is absent when every engine has 30 answers or more', () => {
    expect(thinEnginesNotice(answers(100, 100, 30))).toBeNull();
  });

  it('names the one thin engine and what the others have', () => {
    expect(thinEnginesNotice(answers(100, 100, 20))).toBe(
      'Gemini has 20 answers so far, against 100 for each of the others. Every Gemini number on this page is thin.',
    );
    expect(thinEnginesNotice(answers(96, 104, 20))).toBe(
      'Gemini has 20 answers so far, against 96 to 104 for each of the others. Every Gemini number on this page is thin.',
    );
  });

  it('names several thin engines', () => {
    expect(thinEnginesNotice(answers(100, 12, 20))).toBe(
      'Anthropic and Gemini have 12 and 20 answers so far, against 100 for each of the others. Every number of theirs on this page is thin.',
    );
  });

  it('names the one solid engine', () => {
    expect(thinEnginesNotice(answers(24, 24, 24, 30))).toBe(
      'OpenAI, Anthropic and Gemini have 24, 24 and 24 answers so far, against 30 for Perplexity. Every number of theirs on this page is thin.',
    );
  });

  it('says so when every engine is thin', () => {
    expect(thinEnginesNotice(answers(29, 24, 24, 24))).toBe(
      'The engines have 29, 24, 24 and 24 answers so far (OpenAI, Anthropic, Gemini and Perplexity). Every number on this page is thin.',
    );
  });

  it('does not call an engine without answers thin', () => {
    expect(thinEnginesNotice(answers(100, 100, 0))).toBeNull();
    expect(thinEnginesNotice(answers(100, 100, 0, 12))).toBe(
      'Perplexity has 12 answers so far, against 100 for each of the others. Every Perplexity number on this page is thin.',
    );
  });
});

describe('the engine with most citations', () => {
  const citations = (...ns: number[]) =>
    (['openai', 'anthropic', 'google', 'perplexity'] as EngineId[]).map(
      (engineId, i) => ({
        engineId,
        ownSiteCitationRate: {
          value: ns[i] ? 0 : null,
          count: 0,
          n: ns[i] ?? 0,
        },
      }),
    );

  it('is the one with more than half of them', () => {
    expect(mostCitations(citations(100, 90, 20, 400))).toBe('perplexity');
  });

  it('is none when no engine has more than half', () => {
    expect(mostCitations(citations(136, 99, 107, 107))).toBeNull();
    expect(mostCitations(citations(50, 0, 0, 50))).toBeNull();
    expect(mostCitations(citations(0, 0, 0, 0))).toBeNull();
  });
});
