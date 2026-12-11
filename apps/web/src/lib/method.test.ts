import { describe, expect, it } from 'vitest';
import { autoAdded, inWords, nameList, shareText } from './method.ts';

describe('the sentences of the Method page', () => {
  it('writes a small count as a word and a larger one as digits', () => {
    expect(inWords(4)).toBe('four');
    expect(inWords(0)).toBe('no');
    expect(inWords(10)).toBe('ten');
    expect(inWords(11)).toBe('11');
    expect(inWords(1284)).toBe('1,284');
  });

  it('writes a threshold without a needless decimal', () => {
    expect(shareText(0.03)).toBe('3%');
    expect(shareText(0.025)).toBe('2.5%');
    expect(shareText(0.1)).toBe('10%');
  });

  it('joins names as a sentence does', () => {
    expect(nameList([])).toBe('');
    expect(nameList(['A'])).toBe('A');
    expect(nameList(['A', 'B'])).toBe('A and B');
    expect(nameList(['A', 'B', 'C'])).toBe('A, B, and C');
    expect(nameList(['A', 'B', 'C', 'D'], 2)).toBe('A, B, and 2 more');
  });
});

describe('autoAdded', () => {
  const promotion = (promotedAt: string) => ({
    promotedAt,
    answers: 12,
    sample: 300,
  });

  it('separates the brands the rule added from those a person added', () => {
    const brands = [
      { name: 'Hand', promotion: null },
      { name: 'Later', promotion: promotion('2026-12-12T03:00:00.000Z') },
      { name: 'First', promotion: promotion('2026-12-11T03:00:00.000Z') },
      { name: 'Also first', promotion: promotion('2026-12-11T03:00:01.000Z') },
    ];

    expect(autoAdded(brands, 'UTC')).toEqual({
      total: 3,
      manual: 1,
      firstDay: '2026-12-11',
      firstNames: ['First', 'Also first'],
    });
    // 03:00 UTC is still the evening before in Los Angeles.
    expect(autoAdded(brands, 'America/Los_Angeles').firstDay).toBe(
      '2026-12-10',
    );
  });

  it('has no first day when the rule has added nothing', () => {
    expect(autoAdded([{ name: 'Hand', promotion: null }], 'UTC')).toEqual({
      total: 0,
      manual: 1,
      firstDay: null,
      firstNames: [],
    });
  });
});
