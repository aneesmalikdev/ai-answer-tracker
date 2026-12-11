import type { ResponseSummary } from '@tracker/core';
import { describe, expect, it } from 'vitest';
import {
  amount,
  between,
  cellKind,
  enginesDiffer,
  firstBrands,
  gridDays,
  gridPage,
  promptNumbers,
  sampleRange,
  shownRuns,
  thinness,
  tintOf,
} from './prompts.ts';

describe('sample sizes of a block', () => {
  it('gives the smallest and the largest, or null for none', () => {
    expect(sampleRange([15, 4, 8])).toEqual({ min: 4, max: 15 });
    expect(sampleRange([])).toBeNull();
  });

  it('writes one number when all are the same', () => {
    expect(between({ min: 5, max: 5 })).toBe('5');
    expect(between({ min: 4, max: 1500 })).toBe('4 to 1,500');
  });

  it('names what the range counts', () => {
    expect(amount({ min: 4, max: 15 }, 'answer')).toBe('4 to 15 answers');
    expect(amount({ min: 1, max: 1 }, 'group')).toBe('1 group');
    expect(amount({ min: 0, max: 0 }, 'group')).toBe('0 groups');
  });

  it('says whether all, some, or none of the samples are thin', () => {
    expect(thinness([4, 15, 29])).toBe('all');
    expect(thinness([4, 30])).toBe('some');
    expect(thinness([30, 320])).toBe('none');
  });

  it('leaves out samples of 0: they are no data, not thin', () => {
    expect(thinness([0, 12])).toBe('all');
    expect(thinness([0, 40])).toBe('none');
    expect(thinness([])).toBe('none');
  });
});

describe('the number of a prompt', () => {
  it('is its place in the list, from 1', () => {
    const numbers = promptNumbers([{ id: 21 }, { id: 22 }, { id: 40 }]);
    expect(numbers.get(21)).toBe(1);
    expect(numbers.get(40)).toBe(3);
    expect(numbers.get(1)).toBeUndefined();
  });
});

describe('the most named brand per engine', () => {
  it('differs when two engines that answered have different ones', () => {
    expect(
      enginesDiffer([
        { answers: 4, leaderBrandId: 1 },
        { answers: 4, leaderBrandId: 2 },
      ]),
    ).toBe(true);
    expect(
      enginesDiffer([
        { answers: 4, leaderBrandId: 1 },
        { answers: 4, leaderBrandId: null },
      ]),
    ).toBe(true);
  });

  it('does not differ when they agree, or when only one answered', () => {
    expect(
      enginesDiffer([
        { answers: 4, leaderBrandId: 1 },
        { answers: 2, leaderBrandId: 1 },
      ]),
    ).toBe(false);
    expect(
      enginesDiffer([
        { answers: 4, leaderBrandId: 1 },
        { answers: 0, leaderBrandId: null },
      ]),
    ).toBe(false);
  });
});

describe('the first brands of a prompt', () => {
  const cells = [
    { brandId: 3, firstPlace: 0 },
    { brandId: 9, firstPlace: 2 },
    { brandId: 4, firstPlace: 5 },
    { brandId: 14, firstPlace: 2 },
    { brandId: 5, firstPlace: 1 },
    { brandId: 1, firstPlace: 1 },
    { brandId: 7, firstPlace: 1 },
  ];

  it('lists the brands named first, the most often first', () => {
    expect(firstBrands(cells)).toEqual([
      { brandId: 4, times: 5 },
      { brandId: 9, times: 2 },
      { brandId: 14, times: 2 },
      { brandId: 5, times: 1 },
      { brandId: 1, times: 1 },
      { brandId: 7, times: 1 },
    ]);
  });

  it('gives a tint to the first five only', () => {
    const order = firstBrands(cells);
    expect(tintOf(order, 4)).toBe(1);
    expect(tintOf(order, 1)).toBe(5);
    expect(tintOf(order, 7)).toBe(0);
    expect(tintOf(order, 3)).toBe(0);
  });
});

describe('a cell of the grid', () => {
  const brand = { id: 1, name: 'Acme' };

  it('tells the five reasons for no brand apart', () => {
    expect(
      cellKind({ status: 'failed', parseStatus: 'none', firstBrand: null }),
    ).toBe('failed');
    expect(
      cellKind({ status: 'pending', parseStatus: 'none', firstBrand: null }),
    ).toBe('waiting');
    expect(
      cellKind({ status: 'running', parseStatus: 'none', firstBrand: null }),
    ).toBe('waiting');
    expect(
      cellKind({ status: 'ok', parseStatus: 'queued', firstBrand: null }),
    ).toBe('unparsed');
    expect(
      cellKind({ status: 'ok', parseStatus: 'none', firstBrand: null }),
    ).toBe('unparsed');
    expect(
      cellKind({ status: 'ok', parseStatus: 'failed', firstBrand: null }),
    ).toBe('parser_failed');
    expect(
      cellKind({ status: 'ok', parseStatus: 'parsed', firstBrand: null }),
    ).toBe('no_brand');
  });

  it('is a brand only for a parsed answer that names one', () => {
    expect(
      cellKind({ status: 'ok', parseStatus: 'parsed', firstBrand: brand }),
    ).toBe('brand');
  });
});

function call(
  id: number,
  runId: number,
  slot: string,
  engineId: ResponseSummary['engineId'],
  sampleNo = 1,
): ResponseSummary {
  return {
    id,
    runId,
    slot,
    prompt: { id: 1, text: 'A question' },
    engineId,
    sampleNo,
    status: 'ok',
    parseStatus: 'parsed',
    firstBrand: null,
    completedAt: slot,
    latencyMs: 100,
  };
}

describe('the rows of the grid', () => {
  const items = [
    call(8, 3, '2026-12-10T06:00:00.000Z', 'openai'),
    call(7, 3, '2026-12-10T06:00:00.000Z', 'google'),
    call(6, 2, '2026-12-10T00:00:00.000Z', 'openai', 2),
    call(5, 2, '2026-12-10T00:00:00.000Z', 'openai', 1),
    call(4, 1, '2026-12-09T18:00:00.000Z', 'openai'),
  ];

  it('groups the calls by run and sample, and the runs by day', () => {
    const days = gridDays(items, 'UTC');
    expect(days.map((d) => d.day)).toEqual(['2026-12-10', '2026-12-09']);
    expect(days[0]?.runs.map((r) => r.key)).toEqual(['3|1', '2|1', '2|2']);
    expect(days[0]?.runs[0]?.cells.openai?.id).toBe(8);
    expect(days[0]?.runs[0]?.cells.google?.id).toBe(7);
    expect(days[0]?.runs[0]?.cells.anthropic).toBeUndefined();
  });

  it("counts the days in the reader's zone", () => {
    // In Dubai the 18:00 UTC run is at 22:00, and 00:00 UTC is 04:00 on the
    // same day; in Los Angeles every run moves to the day before.
    expect(gridDays(items, 'Asia/Dubai').map((d) => d.day)).toEqual([
      '2026-12-10',
      '2026-12-09',
    ]);
    expect(gridDays(items, 'America/Los_Angeles').map((d) => d.day)).toEqual([
      '2026-12-09',
    ]);
  });

  it('puts the newest run first whatever order the calls come in', () => {
    const days = gridDays([...items].reverse(), 'UTC');
    expect(days[0]?.runs[0]?.slot).toBe('2026-12-10T06:00:00.000Z');
    expect(days.at(-1)?.day).toBe('2026-12-09');
  });
});

describe('one page of the grid', () => {
  const days = ['2026-12-10', '2026-12-09', '2026-12-08'].map((day) => ({
    day,
    runs: [],
  }));

  it('shows everything when it fits, with no link to older runs', () => {
    expect(gridPage(days, false, 10)).toEqual({ shown: days, olderThan: null });
  });

  it('shows the newest days and points at the last one shown', () => {
    const page = gridPage(days, false, 2);
    expect(page.shown.map((d) => d.day)).toEqual(['2026-12-10', '2026-12-09']);
    expect(page.olderThan).toBe('2026-12-09');
  });

  it('leaves out the oldest day when the list of calls was cut there', () => {
    const page = gridPage(days, true, 10);
    expect(page.shown.map((d) => d.day)).toEqual(['2026-12-10', '2026-12-09']);
    expect(page.olderThan).toBe('2026-12-09');
  });

  it('keeps a single day even when the list was cut', () => {
    const page = gridPage(days.slice(0, 1), true, 10);
    expect(page.shown).toHaveLength(1);
    expect(page.olderThan).toBe('2026-12-10');
  });

  it('has nothing to show for no calls', () => {
    expect(gridPage([], false)).toEqual({ shown: [], olderThan: null });
  });
});

describe('the sentence that says which runs are shown', () => {
  it('says that these are all runs when nothing is older', () => {
    expect(shownRuns({ days: 2, older: false, ranged: false })).toBe(
      'These are all runs so far. Older runs appear as a link here once there are more than 10 days.',
    );
    expect(shownRuns({ days: 2, older: false, ranged: true })).toMatch(
      /^These are all runs in this date range\./,
    );
  });

  it('names the days of a page that has older runs after it', () => {
    expect(shownRuns({ days: 10, older: true, ranged: false })).toBe(
      'These are the runs of the newest 10 days.',
    );
    expect(
      shownRuns({ days: 1, before: '2026-12-03', older: true, ranged: false }),
    ).toBe('These are the runs of the 1 day before 3 Dec 2026.');
  });

  it('says so on the last page', () => {
    expect(
      shownRuns({ days: 4, before: '2026-12-03', older: false, ranged: false }),
    ).toBe('These are the oldest runs, before 3 Dec 2026.');
  });
});
