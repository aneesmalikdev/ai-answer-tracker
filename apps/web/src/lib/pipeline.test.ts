import { describe, expect, it } from 'vitest';
import { failedCalls, percentiles, sampleOf } from './pipeline.ts';

describe('percentiles', () => {
  it('writes the median and the 95th percentile with one sample', () => {
    expect(percentiles({ p50: 4200, p95: 2336380, n: 398 })).toEqual({
      p50: '4.2 s',
      p95: '38.9 min',
      sample: 'n 398',
      className: '',
      n: 398,
    });
  });

  it('marks a sample under 30 as thin', () => {
    expect(percentiles({ p50: 1000, p95: 2000, n: 29 }).className).toBe('thin');
    expect(percentiles({ p50: 1000, p95: 2000, n: 30 }).className).toBe('');
  });

  it('shows no data as a dash with its reason, and a real zero as zero', () => {
    expect(percentiles({ p50: null, p95: null, n: 0 }, 'no call')).toEqual({
      p50: '–',
      p95: '–',
      sample: 'no call',
      className: 'nd',
      n: 0,
    });
    expect(percentiles({ p50: 0, p95: 0, n: 40 }).p50).toBe('0.0 s');
  });
});

describe('sampleOf', () => {
  it('names what the sample counts, and leaves a reason as it is', () => {
    expect(
      sampleOf(percentiles({ p50: 1, p95: 2, n: 1284 }), 'successful calls'),
    ).toBe('n 1,284 successful calls');
    expect(
      sampleOf(
        percentiles({ p50: null, p95: null, n: 0 }, 'no successful call'),
        'successful calls',
      ),
    ).toBe('no successful call');
  });
});

describe('failedCalls', () => {
  it('is the finished calls that did not end ok', () => {
    expect(
      failedCalls({ calls: 400, okRate: { value: 0.8, count: 320, n: 400 } }),
    ).toBe(80);
    expect(
      failedCalls({ calls: 0, okRate: { value: null, count: 0, n: 0 } }),
    ).toBe(0);
  });
});
