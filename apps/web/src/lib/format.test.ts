import { describe, expect, it } from 'vitest';
import {
  count,
  dateTime,
  day,
  dayRange,
  dayShort,
  decimal,
  localDay,
  mean,
  percent,
  plural,
  rate,
  rateWithSample,
  seconds,
  time,
  timeWithSeconds,
  usd,
} from './format.ts';

describe('formatting', () => {
  it('writes a share as a whole percentage, or a dash with no sample', () => {
    expect(percent(0.631)).toBe('63%');
    expect(percent(1)).toBe('100%');
    expect(percent(null)).toBe('–');
  });

  it('keeps one decimal under 10%, so a small share is not rounded away', () => {
    expect(percent(0.034)).toBe('3.4%');
    expect(percent(0.004)).toBe('0.4%');
    expect(percent(0.0994)).toBe('9.9%');
    expect(percent(0.0996)).toBe('10%');
    expect(percent(0)).toBe('0%');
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
    expect(count(1284)).toBe('1,284');
    expect(count(null)).toBe('–');
    expect(decimal(4 / 3)).toBe('1.33');
    expect(decimal(null)).toBe('–');
    expect(seconds(12840)).toBe('12.8 s');
    expect(seconds(119_940)).toBe('119.9 s');
    expect(seconds(2_336_380)).toBe('38.9 min');
    expect(seconds(9_000_000)).toBe('2.5 h');
    expect(seconds(null)).toBe('–');
    expect(usd(0.0196)).toBe('$0.020');
    expect(usd(23.4)).toBe('$23.40');
    expect(usd(null)).toBe('–');
  });

  it('writes days', () => {
    expect(day('2026-12-09')).toBe('9 Dec 2026');
    expect(dayShort('2026-12-09')).toBe('9 Dec');
    expect(dayShort('2026-01-31')).toBe('31 Jan');
  });

  it("writes times in the reader's zone, with the day they fall on there", () => {
    const evening = '2026-12-09T22:30:12.345Z';
    expect(time(evening, 'UTC')).toBe('22:30');
    expect(dateTime(evening, 'UTC')).toBe('9 Dec 2026, 22:30');
    // Four hours ahead in Dubai: the next day.
    expect(localDay(evening, 'Asia/Dubai')).toBe('2026-12-10');
    expect(dateTime(evening, 'Asia/Dubai')).toBe('10 Dec 2026, 02:30');
    expect(timeWithSeconds(evening, 'Asia/Dubai')).toBe('02:30:12');
    // Half an hour off the hour in India, under either of its names.
    expect(time(evening, 'Asia/Kolkata')).toBe('04:00');
    expect(time(evening, 'Asia/Calcutta')).toBe('04:00');
    // Midnight is 00:00, not 24:00.
    expect(time('2026-12-09T20:00:00.000Z', 'Asia/Dubai')).toBe('00:00');
    expect(dateTime(null, 'UTC')).toBe('–');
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

describe('a rate as a cell prints it', () => {
  it('prints the value over its own sample', () => {
    expect(rate({ value: 202 / 256, count: 202, n: 256 })).toEqual({
      value: '79%',
      sample: '202 / 256',
      count: '202',
      className: '',
      width: '78.9%',
      sort: 202 / 256,
      n: 256,
      href: '',
    });
  });

  it('marks a sample under 30 as thin, loudly or quietly', () => {
    const thin = { value: 0.4, count: 8, n: 20 };
    expect(rate(thin).className).toBe('thin');
    expect(rate(thin, { quiet: true }).className).toBe('tq');
    expect(rate({ value: 0.5, count: 15, n: 30 }).className).toBe('');
  });

  it('tells a real zero from no data', () => {
    const zero = rate({ value: 0, count: 0, n: 100 });
    expect(zero.value).toBe('0%');
    expect(zero.sample).toBe('0 / 100');
    expect(zero.className).toBe('');
    expect(zero.sort).toBe(0);

    const none = rate({ value: null, count: 0, n: 0 }, { why: 'no mentions' });
    expect(none).toMatchObject({
      value: '–',
      sample: 'no mentions',
      count: '',
      className: 'nd',
      width: '0%',
      sort: -1,
      n: 0,
    });
    expect(rate(null).sample).toBe('no data');
    expect(rate(undefined).className).toBe('nd');
  });

  it('takes another sample line, but never in place of the reason', () => {
    const value = { value: 0.5, count: 1284, n: 2568 };
    expect(rate(value).sample).toBe('1,284 / 2,568');
    expect(rate(value, { sample: '' }).sample).toBe('');
    expect(rate(null, { sample: '' }).sample).toBe('no data');
    expect(rate(value, { href: '/responses?brandId=3' }).href).toBe(
      '/responses?brandId=3',
    );
  });
});

describe('a mean as a cell prints it', () => {
  it('prints one decimal over n, or as many as asked for', () => {
    expect(mean({ value: 2.344, n: 256 })).toEqual({
      value: '2.3',
      sample: 'n 256',
      className: '',
      sort: 2.344,
      n: 256,
    });
    expect(mean({ value: 2.344, n: 256 }, { digits: 2 }).value).toBe('2.34');
    expect(mean({ value: 0.0196, n: 40 }, { format: usd }).value).toBe(
      '$0.020',
    );
  });

  it('marks thin samples and no data like a rate', () => {
    expect(mean({ value: 1.5, n: 12 }).className).toBe('thin');
    expect(mean({ value: 1.5, n: 12 }, { quiet: true }).className).toBe('tq');
    expect(mean({ value: null, n: 0 }, { why: 'no mentions' })).toEqual({
      value: '–',
      sample: 'no mentions',
      className: 'nd',
      sort: -1,
      n: 0,
    });
  });

  it('sorts no data last where lower is better', () => {
    expect(mean(null, { low: true }).sort).toBe(99);
  });
});
