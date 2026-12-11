import { describe, expect, it } from 'vitest';
import { lineChart } from './line-chart.ts';

const rate = (count: number, n: number) => ({ value: count / n, count, n });
const none = { value: null, count: 0, n: 0 };

describe('the geometry of a line chart', () => {
  const days = [
    { day: '2026-12-10', answers: 320, href: '/responses?from=2026-12-10' },
    { day: '2026-12-11', answers: 140 },
  ];

  it('draws a line from 10% to 90% of the width, 0% at the bottom', () => {
    const chart = lineChart(
      [
        {
          name: 'Ahrefs',
          color: '1',
          highlighted: true,
          values: [rate(160, 320), rate(35, 140)],
        },
      ],
      days,
      320,
    );
    expect(chart.lines).toEqual([
      { d: 'M10.00 50.00 L90.00 75.00', className: 'ln ln-1' },
    ]);
    expect(chart.points).toEqual([
      {
        left: '10%',
        top: '50%',
        className: 'pt c-1',
        title: 'Ahrefs, 10 Dec 2026: 50% (160 of 320)',
      },
      {
        left: '90%',
        top: '75%',
        className: 'pt c-1 ho',
        title: 'Ahrefs, 11 Dec 2026: 25% (35 of 140)',
      },
    ]);
    expect(chart.grid.map((line) => line.label)).toEqual([
      '0%',
      '25%',
      '50%',
      '75%',
      '100%',
    ]);
  });

  it('marks a newest day with fewer answers than a full day', () => {
    const chart = lineChart([], days, 320);
    expect(chart.band).toEqual({ left: '85%', width: '10%' });
    expect(chart.labels).toEqual([
      {
        left: '10%',
        className: 'xl x0',
        label: '10 Dec',
        sample: '320 of 320 answers',
        tag: '',
        href: '/responses?from=2026-12-10',
      },
      {
        left: '90%',
        className: 'xl x1',
        label: '11 Dec',
        sample: '140 of 320 answers',
        tag: 'in progress',
        href: undefined,
      },
    ]);
    expect(lineChart([], days, 140).band).toBeNull();
    expect(lineChart([], days).band).toBeNull();
    expect(lineChart([], days).labels[1]?.sample).toBe('140 answers');
  });

  it('leaves a gap for a day without answers, never a zero', () => {
    const three = [...days, { day: '2026-12-12', answers: 320 }];
    const chart = lineChart(
      [
        {
          name: 'Gemini',
          color: 'google',
          highlighted: true,
          values: [rate(1, 4), none, rate(2, 4)],
        },
      ],
      three,
    );
    expect(chart.lines[0]?.d).toBe('M10.00 75.00 M90.00 50.00');
    expect(chart.points).toHaveLength(2);
    expect(chart.lines[0]?.className).toBe('ln ln-google');
  });

  it('draws the grey lines first and gives them no points', () => {
    const chart = lineChart(
      [
        { name: 'A', color: '1', highlighted: true, values: [rate(1, 2)] },
        { name: 'B', color: '', highlighted: false, values: [rate(1, 2)] },
      ],
      [{ day: '2026-12-10', answers: 2 }],
    );
    expect(chart.lines.map((line) => line.className)).toEqual([
      'ln ln-m',
      'ln ln-1',
    ]);
    // One day sits in the middle.
    expect(chart.points).toEqual([
      expect.objectContaining({ left: '50%', className: 'pt c-1' }),
    ]);
    expect(chart.labels[0]?.className).toBe('xl');
  });

  it('labels about seven days of a long series, and always the newest', () => {
    const month = Array.from({ length: 30 }, (_, i) => ({
      day: `2026-11-${String(i + 1).padStart(2, '0')}`,
      answers: 320,
    }));
    const chart = lineChart(
      [
        {
          name: 'A',
          color: '1',
          highlighted: true,
          values: month.map(() => rate(1, 2)),
        },
      ],
      month,
      320,
    );
    expect(chart.labels.map((label) => label.label)).toEqual([
      '1 Nov',
      '6 Nov',
      '11 Nov',
      '16 Nov',
      '21 Nov',
      '26 Nov',
      '30 Nov',
    ]);
    // A long series marks only its newest day.
    expect(chart.points).toHaveLength(1);
  });
});
