import { describe, expect, it } from 'vitest';
import {
  dateTime,
  day,
  dayRange,
  decimal,
  percent,
  plural,
  rateWithSample,
  seconds,
  usd,
} from './format.ts';

describe('formatting', () => {
  it('writes a share as a whole percentage, or a dash with no sample', () => {
    expect(percent(0.631)).toBe('63%');
    expect(percent(1)).toBe('100%');
    expect(percent(null)).toBe('–');
  });

  it('writes a rate with the counts behind it', () => {
    expect(rateWithSample({ value: 12 / 19, count: 12, n: 19 })).toBe(
      '63% (12 of 19)',
    );
    expect(rateWithSample({ value: null, count: 0, n: 0 })).toBe('– (0 of 0)');
  });

  it('writes a count with its noun', () => {
    expect(plural(1, 'answer')).toBe('1 answer');
    expect(plural(1284, 'answer')).toBe('1,284 answers');
    expect(plural(2, 'reply', 'replies')).toBe('2 replies');
  });

  it('writes numbers, seconds, and dollars', () => {
    expect(decimal(4 / 3)).toBe('1.33');
    expect(decimal(null)).toBe('–');
    expect(seconds(12840)).toBe('12.8 s');
    expect(seconds(2_336_380)).toBe('38.9 min');
    expect(seconds(null)).toBe('–');
    expect(usd(0.0196)).toBe('$0.020');
    expect(usd(23.4)).toBe('$23.40');
  });

  it('writes days and times in UTC', () => {
    expect(day('2026-12-09')).toBe('9 Dec 2026');
    expect(dateTime('2026-12-09T18:00:00.000Z')).toBe('9 Dec 2026, 18:00 UTC');
  });

  it('writes the range of days the data covers', () => {
    expect(dayRange({ firstDay: '2026-12-08', lastDay: '2026-12-10' })).toBe(
      '8 Dec 2026 to 10 Dec 2026',
    );
    expect(dayRange({ firstDay: '2026-12-08', lastDay: '2026-12-08' })).toBe(
      '8 Dec 2026',
    );
    expect(dayRange({ firstDay: null, lastDay: null })).toBeNull();
  });
});
