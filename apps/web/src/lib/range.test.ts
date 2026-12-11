import { describe, expect, it } from 'vitest';
import {
  coverageLabel,
  addDays,
  presetRange,
  rangeLabel,
  rangeLinks,
  rangeQuery,
  today,
  withRange,
} from './range.ts';

describe('the date range in the header', () => {
  it("takes today as a date in the reader's zone", () => {
    const late = new Date('2026-12-11T23:59:59Z');
    expect(today('UTC', late)).toBe('2026-12-11');
    expect(today('UTC', new Date('2026-12-12T00:00:00Z'))).toBe('2026-12-12');
    // Already the next morning in Dubai, still the afternoon in Los Angeles.
    expect(today('Asia/Dubai', late)).toBe('2026-12-12');
    expect(today('America/Los_Angeles', late)).toBe('2026-12-11');
  });

  it('counts days across months and years', () => {
    expect(addDays('2026-12-11', -6)).toBe('2026-12-05');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('makes "last 7 days" seven days that end today', () => {
    expect(presetRange(7, '2026-12-11')).toEqual({
      from: '2026-12-05',
      to: '2026-12-11',
    });
    expect(presetRange(30, '2026-12-11')).toEqual({
      from: '2026-11-12',
      to: '2026-12-11',
    });
    expect(presetRange(null, '2026-12-11')).toEqual({});
  });

  it('writes the range into the address and keeps the path', () => {
    expect(
      withRange('/prompts/12', '', { from: '2026-12-05', to: '2026-12-11' }),
    ).toBe('/prompts/12?from=2026-12-05&to=2026-12-11');
    expect(withRange('/prompts/12', 'from=2026-12-05&to=2026-12-11', {})).toBe(
      '/prompts/12',
    );
  });

  it('keeps the other filters and drops the page cursor', () => {
    expect(
      withRange('/responses', 'brandId=3&cursor=950&from=2026-11-01', {
        from: '2026-12-05',
        to: '2026-12-11',
      }),
    ).toBe('/responses?brandId=3&from=2026-12-05&to=2026-12-11');
  });

  it('offers three links and marks the one in the address', () => {
    const links = rangeLinks(
      '/engines',
      'from=2026-12-05&to=2026-12-11',
      '2026-12-11',
    );
    expect(links).toEqual([
      { label: 'Whole period', href: '/engines', on: false },
      {
        label: 'Last 7 days',
        href: '/engines?from=2026-12-05&to=2026-12-11',
        on: true,
      },
      {
        label: 'Last 30 days',
        href: '/engines?from=2026-11-12&to=2026-12-11',
        on: false,
      },
    ]);
  });

  it('marks the whole period with no range, and nothing for another range', () => {
    expect(rangeLinks('/', '', '2026-12-11').map((link) => link.on)).toEqual([
      true,
      false,
      false,
    ]);
    expect(
      rangeLinks('/', 'from=2026-12-01&to=2026-12-02', '2026-12-11').some(
        (link) => link.on,
      ),
    ).toBe(false);
    // A value that is not a day counts as no range.
    expect(rangeLinks('/', 'from=soon', '2026-12-11')[0]?.on).toBe(true);
  });

  it('carries the range to another page', () => {
    expect(rangeQuery('brandId=3&from=2026-12-05&to=2026-12-11')).toBe(
      '?from=2026-12-05&to=2026-12-11',
    );
    expect(rangeQuery('brandId=3')).toBe('');
    expect(rangeQuery('from=x')).toBe('');
  });

  it('says the range in words', () => {
    expect(rangeLabel('from=2026-12-05&to=2026-12-11')).toBe(
      '5 Dec to 11 Dec 2026',
    );
    expect(rangeLabel('from=2026-12-20&to=2027-01-02')).toBe(
      '20 Dec 2026 to 2 Jan 2027',
    );
    expect(rangeLabel('from=2026-12-11&to=2026-12-11')).toBe('11 Dec 2026');
    expect(rangeLabel('from=2026-12-05')).toBe('from 5 Dec 2026');
    expect(rangeLabel('to=2026-12-11')).toBe('to 11 Dec 2026');
    expect(rangeLabel('')).toBe('');
  });
});

describe('the days the header says a page covers', () => {
  const days = ['2026-12-10', '2026-12-11', '2026-12-08'];

  it('gives the days with answers of the whole period, in order', () => {
    expect(coverageLabel(days, '')).toBe('8 Dec to 11 Dec 2026 · 3 days');
  });

  it('keeps to the range in the address', () => {
    expect(coverageLabel(days, 'from=2026-12-09&to=2026-12-31')).toBe(
      '10 Dec to 11 Dec 2026 · 2 days',
    );
    expect(coverageLabel(days, 'from=2026-12-11&to=2026-12-11')).toBe(
      '11 Dec 2026 · 1 day',
    );
    expect(coverageLabel(days, 'to=2026-12-08')).toBe('8 Dec 2026 · 1 day');
  });

  it('counts only the days that have answers', () => {
    // 9 Dec has none, so 8 to 10 Dec is two days, not three.
    expect(coverageLabel(days, 'to=2026-12-10')).toBe(
      '8 Dec to 10 Dec 2026 · 2 days',
    );
  });

  it('writes both years when the days cross one', () => {
    expect(coverageLabel(['2026-12-31', '2027-01-01'], '')).toBe(
      '31 Dec 2026 to 1 Jan 2027 · 2 days',
    );
  });

  it('says when there is nothing to cover', () => {
    expect(coverageLabel(days, 'from=2027-01-01')).toBe(
      'No answers in this range',
    );
    expect(coverageLabel([], '')).toBe('No answers yet');
  });
});
