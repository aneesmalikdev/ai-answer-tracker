import { describe, expect, it } from 'vitest';
import { bestForExamples, ordinal, thinPromptsNote } from './brand.ts';

describe('a position as a word', () => {
  it('writes the ending of each number', () => {
    expect([1, 2, 3, 4, 10].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '10th',
    ]);
    expect([11, 12, 13, 21, 22, 23, 111].map(ordinal)).toEqual([
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '111th',
    ]);
  });
});

describe('the "best for" phrases that are quoted', () => {
  it('shows at most three, in the order given', () => {
    expect(
      bestForExamples([
        'small agencies',
        'enterprise SEO teams',
        'daily monitoring',
        'budget buyers',
      ]),
    ).toEqual({
      shown: ['small agencies', 'enterprise SEO teams', 'daily monitoring'],
      repeats: 0,
    });
  });

  it('leaves out a phrase that repeats a longer word of an earlier one', () => {
    expect(
      bestForExamples([
        'enterprise SEO teams',
        'large enterprises',
        'Agencies with many clients',
        'agency reporting',
      ]),
    ).toEqual({
      shown: ['enterprise SEO teams', 'Agencies with many clients'],
      repeats: 2,
    });
  });

  it('does not compare short words', () => {
    expect(bestForExamples(['SEO for b2b', 'SEO for shops']).shown).toEqual([
      'SEO for b2b',
      'SEO for shops',
    ]);
  });

  it('has nothing to show without phrases', () => {
    expect(bestForExamples([])).toEqual({ shown: [], repeats: 0 });
  });
});

describe('the notice above the prompt table', () => {
  it('says once that every prompt is thin', () => {
    expect(thinPromptsNote([16, 16, 16])).toBe(
      'Every value in this table is thin: each prompt has 16 answers so far. Read the order as provisional.',
    );
    expect(thinPromptsNote([4, 6, 5])).toBe(
      'Every value in this table is thin: the prompts have 4 to 6 answers each so far. Read the order as provisional.',
    );
  });

  it('says nothing when a prompt has a solid sample, or there is none', () => {
    expect(thinPromptsNote([16, 30])).toBeNull();
    expect(thinPromptsNote([])).toBeNull();
  });
});
