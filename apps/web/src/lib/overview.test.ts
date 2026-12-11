import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SORT,
  ariaSort,
  brandRows,
  dayChart,
  fullDay,
  groupsPerSquare,
  highlightQuery,
  inProgress,
  inWords,
  lineDistance,
  listOf,
  nextRunText,
  nextSort,
  sortQuery,
  sortRows,
  squares,
  thinEnginesNote,
  toHighlighted,
  toSort,
  toggleHighlighted,
} from './overview.ts';

describe('the order of the brand table', () => {
  it('reads the column and the direction from the address', () => {
    expect(toSort({ sort: 'position', dir: 'desc' })).toEqual({
      column: 'position',
      dir: 'desc',
    });
    expect(toSort({ sort: 'google', dir: 'asc' })).toEqual({
      column: 'google',
      dir: 'asc',
    });
  });

  it('starts a name and a position at the lowest, a share at the highest', () => {
    expect(toSort({ sort: 'brand' }).dir).toBe('asc');
    expect(toSort({ sort: 'position' }).dir).toBe('asc');
    expect(toSort({ sort: 'cited' }).dir).toBe('desc');
    expect(toSort({ sort: 'voice', dir: 'sideways' }).dir).toBe('desc');
  });

  it('ignores a column it does not know', () => {
    expect(toSort({})).toEqual(DEFAULT_SORT);
    expect(toSort({ sort: 'price', dir: 'asc' })).toEqual(DEFAULT_SORT);
    expect(toSort({ sort: ['mention', 'brand'] })).toEqual(DEFAULT_SORT);
  });

  it('leaves the default order out of the address', () => {
    expect(sortQuery(DEFAULT_SORT)).toEqual({});
    expect(sortQuery({ column: 'mention', dir: 'asc' })).toEqual({
      sort: 'mention',
      dir: 'asc',
    });
  });

  it('turns the order round on a second click', () => {
    expect(nextSort(DEFAULT_SORT, 'mention')).toEqual({
      column: 'mention',
      dir: 'asc',
    });
    expect(nextSort(DEFAULT_SORT, 'position')).toEqual({
      column: 'position',
      dir: 'asc',
    });
    expect(nextSort({ column: 'position', dir: 'asc' }, 'position').dir).toBe(
      'desc',
    );
  });

  it('names the direction for a screen reader', () => {
    expect(ariaSort(DEFAULT_SORT, 'mention')).toBe('descending');
    expect(ariaSort({ column: 'brand', dir: 'asc' }, 'brand')).toBe(
      'ascending',
    );
    expect(ariaSort(DEFAULT_SORT, 'brand')).toBe('none');
  });

  const rows = [
    { place: 1, name: 'beta', values: { mention: 0.8, position: 2.5 } },
    { place: 2, name: 'Alpha', values: { mention: 0.5, position: 1.2 } },
    { place: 3, name: 'Gamma', values: { mention: 0.5, position: null } },
    { place: 4, name: 'delta', values: { mention: 0 } },
  ];
  const names = (sorted: typeof rows) => sorted.map((row) => row.name);

  it('orders by a column, and keeps the place of equal rows', () => {
    expect(names(sortRows(rows, DEFAULT_SORT))).toEqual([
      'beta',
      'Alpha',
      'Gamma',
      'delta',
    ]);
    expect(names(sortRows(rows, { column: 'mention', dir: 'asc' }))).toEqual([
      'delta',
      'Alpha',
      'Gamma',
      'beta',
    ]);
  });

  it('puts a row with no data last in both directions', () => {
    expect(names(sortRows(rows, { column: 'position', dir: 'asc' }))).toEqual([
      'Alpha',
      'beta',
      'Gamma',
      'delta',
    ]);
    expect(names(sortRows(rows, { column: 'position', dir: 'desc' }))).toEqual([
      'beta',
      'Alpha',
      'Gamma',
      'delta',
    ]);
  });

  it('orders names without regard to capitals', () => {
    expect(names(sortRows(rows, { column: 'brand', dir: 'asc' }))).toEqual([
      'Alpha',
      'beta',
      'delta',
      'Gamma',
    ]);
  });

  it('does not change the list it is given', () => {
    sortRows(rows, { column: 'brand', dir: 'desc' });
    expect(rows[0]?.name).toBe('beta');
  });
});

describe('the brands the chart highlights', () => {
  const ordered = [7, 3, 9, 1, 4, 8, 2];

  it('highlights the five most named without a choice', () => {
    expect(toHighlighted(undefined, ordered)).toEqual([7, 3, 9, 1, 4]);
    expect(toHighlighted(undefined, [7, 3])).toEqual([7, 3]);
  });

  it('keeps the order in which the brands were chosen', () => {
    expect(toHighlighted('2,7,8', ordered)).toEqual([2, 7, 8]);
  });

  it('drops what is not a brand, a repeat, and anything past five', () => {
    expect(toHighlighted('2,x,99,2,-1,7', ordered)).toEqual([2, 7]);
    expect(toHighlighted('2,8,4,1,9,3,7', ordered)).toEqual([2, 8, 4, 1, 9]);
  });

  it('falls back to the five most named when nothing is usable', () => {
    expect(toHighlighted('abc', ordered)).toEqual([7, 3, 9, 1, 4]);
    expect(toHighlighted(['2', '7'], ordered)).toEqual([7, 3, 9, 1, 4]);
  });

  it('can highlight nothing', () => {
    expect(toHighlighted('none', ordered)).toEqual([]);
    expect(highlightQuery([], ordered)).toBe('none');
  });

  it('leaves the usual choice out of the address', () => {
    expect(highlightQuery([7, 3, 9, 1, 4], ordered)).toBeUndefined();
    expect(highlightQuery([3, 7, 9, 1, 4], ordered)).toBe('3,7,9,1,4');
    expect(highlightQuery([2], ordered)).toBe('2');
  });

  it('adds a brand at the end and removes one, up to five', () => {
    expect(toggleHighlighted([7, 3], 9)).toEqual([7, 3, 9]);
    expect(toggleHighlighted([7, 3], 7)).toEqual([3]);
    expect(toggleHighlighted([7, 3, 9, 1, 4], 8)).toBeNull();
    expect(toggleHighlighted([7, 3, 9, 1, 4], 4)).toEqual([7, 3, 9, 1]);
  });
});

describe('the squares of the hero', () => {
  it('draws one square per group while the largest row fits', () => {
    expect(groupsPerSquare(0)).toBe(1);
    expect(groupsPerSquare(160)).toBe(1);
    expect(squares(5, 14)).toEqual({ on: 5, total: 14 });
    expect(squares(0, 0)).toEqual({ on: 0, total: 0 });
  });

  it('lets one square stand for several groups in a long period', () => {
    expect(groupsPerSquare(161)).toBe(2);
    expect(groupsPerSquare(600)).toBe(4);
    expect(squares(150, 600, 4)).toEqual({ on: 38, total: 150 });
  });

  it('never rounds a count to none or to all', () => {
    expect(squares(1, 600, 4)).toEqual({ on: 1, total: 150 });
    expect(squares(599, 600, 4)).toEqual({ on: 149, total: 150 });
    expect(squares(600, 600, 4)).toEqual({ on: 150, total: 150 });
    expect(squares(0, 600, 4)).toEqual({ on: 0, total: 150 });
    expect(squares(1, 3, 4)).toEqual({ on: 1, total: 1 });
  });
});

describe('words in the sentences', () => {
  it('writes a small count as a word', () => {
    expect(inWords(4)).toBe('four');
    expect(inWords(20)).toBe('twenty');
    expect(inWords(21)).toBe('21');
    expect(inWords(1200)).toBe('1,200');
  });

  it('joins names with commas and "and"', () => {
    expect(listOf([])).toBe('');
    expect(listOf(['a'])).toBe('a');
    expect(listOf(['a', 'b'])).toBe('a and b');
    expect(listOf(['a', 'b', 'c'])).toBe('a, b and c');
  });

  it('names the engines whose every number is thin', () => {
    const solid = { name: 'OpenAI', answers: 100 };
    expect(thinEnginesNote([solid])).toBeNull();
    expect(thinEnginesNote([solid, { name: 'Gemini', answers: 20 }])).toBe(
      'Every number in the Gemini column does: that engine has 20 answers.',
    );
    expect(
      thinEnginesNote([
        { name: 'Anthropic', answers: 24 },
        { name: 'Gemini', answers: 29 },
        { name: 'Perplexity', answers: 30 },
      ]),
    ).toBe(
      'Every number in the Anthropic and Gemini columns does: those engines have 24 and 29 answers.',
    );
  });
});

describe('a full day and a day in progress', () => {
  const days = [
    { day: '2026-12-10', answers: 320 },
    { day: '2026-12-11', answers: 140 },
  ];

  it('counts every prompt on every engine in four runs', () => {
    expect(fullDay(20, 4)).toBe(320);
  });

  it('calls only a short day that is today in progress', () => {
    expect(inProgress(days, 320, '2026-12-11')).toBe(true);
    expect(inProgress(days, 320, '2026-12-12')).toBe(false);
    expect(inProgress(days, 140, '2026-12-11')).toBe(false);
    expect(inProgress([], 320, '2026-12-11')).toBe(false);
  });

  const series = [
    {
      name: 'Ahrefs',
      color: '1',
      highlighted: true,
      values: [
        { value: 0.5, count: 160, n: 320 },
        { value: 0.25, count: 35, n: 140 },
      ],
    },
  ];

  it('draws the newest day as in progress while it is today', () => {
    const chart = dayChart(series, days, 320, '2026-12-11');
    expect(chart.band).not.toBeNull();
    expect(chart.points[1]?.className).toBe('pt c-1 ho');
    expect(chart.labels[1]?.tag).toBe('in progress');
    expect(chart.labels[1]?.sample).toBe('140 of 320 answers');
  });

  it('draws a short day in the past as an ordinary day', () => {
    const chart = dayChart(series, days, 320, '2026-12-12');
    expect(chart.band).toBeNull();
    expect(chart.points[1]?.className).toBe('pt c-1');
    expect(chart.labels[1]?.tag).toBe('');
    expect(chart.labels[1]?.sample).toBe('140 of 320 answers');
    expect(chart.lines).toEqual(
      dayChart(series, days, 320, '2026-12-11').lines,
    );
  });
});

describe('the distance from the line', () => {
  it('says how many answers are missing', () => {
    expect(lineDistance(7, 10)).toEqual({
      none: false,
      over: false,
      width: '35.0%',
      text: '3 short',
    });
  });

  it('says when a product is at the line or over it', () => {
    expect(lineDistance(10, 10)).toMatchObject({
      over: true,
      width: '50.0%',
      text: 'at the line',
    });
    expect(lineDistance(16, 10)).toMatchObject({
      over: true,
      width: '80.0%',
      text: '+6 over the line',
    });
  });

  it('fills the bar at twice the line and no further', () => {
    expect(lineDistance(45, 10).width).toBe('100.0%');
  });

  it('has nothing to draw without a count in the window', () => {
    expect(lineDistance(null, 10)).toEqual({
      none: true,
      over: false,
      width: '0%',
      text: '',
    });
    expect(lineDistance(3, 0).none).toBe(true);
  });
});

describe('the rows of the brand table', () => {
  const stats = (count: number) => ({
    mentionRate: { value: count / 40, count, n: 40 },
    averagePosition: { value: 2, n: count },
    firstPlaceShare: { value: 0.25, count: 10, n: 40 },
    shareOfVoice: { value: 0.1, count, n: count * 10 },
    topThreeRate: { value: 1, count, n: count },
    citedRate: { value: 0.5, count: count / 2, n: count },
  });
  const brand = (brandId: number, name: string, count: number) => ({
    brandId,
    name,
    overall: stats(count),
    byEngine: [{ ...stats(count / 2), engineId: 'google' as const }],
    byDay: [],
  });
  const rows = brandRows(
    [brand(7, 'Alder', 20), brand(3, 'Birch', 10), brand(9, 'Cedar', 4)],
    [
      { id: 7, domain: 'alder.example', promotion: null },
      {
        id: 3,
        domain: null,
        promotion: {
          promotedAt: '2026-12-01T00:00:00.000Z',
          answers: 12,
          sample: 80,
        },
      },
    ],
  );

  it('keeps the order it is given and numbers the places', () => {
    expect(rows.map((row) => [row.place, row.brandId])).toEqual([
      [1, 7],
      [2, 3],
      [3, 9],
    ]);
  });

  it('holds the value of every column, also of an engine', () => {
    expect(rows[0]?.values).toEqual({
      mention: 0.5,
      position: 2,
      first: 0.25,
      voice: 0.1,
      top3: 1,
      cited: 0.5,
      google: 0.25,
    });
  });

  it('has no cited rate for a brand without a site', () => {
    expect(rows[1]?.domain).toBeNull();
    expect(rows[1]?.values.cited).toBeNull();
    expect(rows[2]?.values.cited).toBeNull();
  });

  it('marks only a brand the rule added', () => {
    expect(rows.map((row) => row.auto)).toEqual([false, true, false]);
  });
});

describe('what the next run does with a product at the line', () => {
  it('says nothing under the line', () => {
    expect(nextRunText(null, 5)).toBeNull();
  });

  it('says when it is added, and when it waits for a later run', () => {
    expect(nextRunText({ outcome: 'added', by: null }, 5)).toBe(
      'the next daily run adds it',
    );
    expect(nextRunText({ outcome: 'held', by: null }, 5)).toBe(
      'waits for a later run: a run adds at most 5, the most named first',
    );
  });

  it('names what a name clashes with', () => {
    expect(nextRunText({ outcome: 'brand', by: 'Scrunch' }, 5)).toBe(
      'left for a person: the name shares words with the tracked brand Scrunch',
    );
    expect(nextRunText({ outcome: 'product', by: 'Goodie' }, 5)).toBe(
      'left for a person: the name shares words with Goodie, which the rule takes first',
    );
    expect(nextRunText({ outcome: 'ignored', by: 'Gemini' }, 5)).toContain(
      'the ignored name Gemini',
    );
    expect(nextRunText({ outcome: 'common-word', by: null }, 5)).toContain(
      'ordinary word',
    );
  });
});
