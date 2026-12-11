// The geometry of a line chart of rates per day, drawn on the server as SVG
// paths and positioned elements. Everything is a percentage of the plot, so
// the chart needs no measuring in the browser. components/line-chart.tsx
// draws the result.

import type { Rate } from '@tracker/core';
import { count, day, dayShort, percent } from './format.ts';

export interface ChartSeries {
  name: string;
  /**
   * The colour key: "1" to "5" for a highlighted brand, "0" for the heavy
   * line of a total, or an engine id. design.css has a line (`ln-<key>`) and a
   * colour (`c-<key>`) for each.
   */
  color: string;
  /** Drawn in its colour with points. Otherwise a thin grey line. */
  highlighted: boolean;
  /** One rate per day, in the order of `days`. Null or n 0 leaves a gap. */
  values: (Rate | null | undefined)[];
}

export interface ChartDay {
  day: string;
  answers: number;
  /** Where the day's label links to. */
  href?: string;
}

export interface LineChartView {
  lines: { d: string; className: string }[];
  points: { left: string; top: string; className: string; title: string }[];
  grid: { top: string; label: string }[];
  /** The hatched band over a day still in progress. Null when it is whole. */
  band: { left: string; width: string } | null;
  labels: {
    left: string;
    className: string;
    label: string;
    sample: string;
    tag: string;
    href?: string;
  }[];
}

const has = (rate: Rate | null | undefined): rate is Rate =>
  !!rate && rate.n > 0 && rate.value !== null;

/**
 * `fullDay` is how many answers a complete day has. When the newest day has
 * fewer, it is drawn as in progress: a hatched band, hollow points, a tag.
 * Leave it out when that is not known.
 */
export function lineChart(
  series: ChartSeries[],
  days: ChartDay[],
  fullDay?: number,
): LineChartView {
  const n = days.length;
  const last = n - 1;
  const x = (i: number) => (n === 1 ? 50 : 10 + (i * 80) / (n - 1));
  const y = (value: number) => 100 - value * 100;
  const partial =
    n > 0 && fullDay !== undefined && (days[last]?.answers ?? 0) < fullDay;
  const every = Math.ceil(n / 7);

  const lines: (LineChartView['lines'][number] & { order: number })[] = [];
  const points: LineChartView['points'] = [];
  for (const item of series) {
    let d = '';
    let down = false;
    item.values.forEach((rate, i) => {
      if (!has(rate)) {
        down = false;
        return;
      }
      const value = rate.value ?? 0;
      d += `${down ? 'L' : 'M'}${x(i).toFixed(2)} ${y(value).toFixed(2)} `;
      down = true;
      // A long series marks its newest day only.
      if (item.highlighted && (n <= 14 || i === last)) {
        points.push({
          left: `${x(i)}%`,
          top: `${y(value)}%`,
          className: `pt c-${item.color}${i === last && partial ? ' ho' : ''}`,
          title: `${item.name}, ${day(days[i]?.day ?? '')}: ${percent(value)} (${rate.count} of ${rate.n})`,
        });
      }
    });
    lines.push({
      d: d.trim(),
      className: `ln ${item.highlighted ? `ln-${item.color}` : 'ln-m'}`,
      order: item.highlighted ? 1 : 0,
    });
  }
  // Grey lines first, so the highlighted ones are drawn over them.
  lines.sort((a, b) => a.order - b.order);

  return {
    lines: lines.map(({ d, className }) => ({ d, className })),
    points,
    grid: [0, 25, 50, 75, 100].map((value) => ({
      top: `${100 - value}%`,
      label: `${value}%`,
    })),
    band: partial
      ? {
          left: `${x(last) - (n > 14 ? 1.5 : 5)}%`,
          width: `${n > 14 ? 3 : 10}%`,
        }
      : null,
    labels: days
      .map((entry, i) => ({
        i,
        label: {
          left: `${x(i)}%`,
          className:
            n > 1 && i === 0 ? 'xl x0' : n > 1 && i === last ? 'xl x1' : 'xl',
          label: dayShort(entry.day),
          sample:
            fullDay === undefined
              ? `${count(entry.answers)} answers`
              : `${count(entry.answers)} of ${count(fullDay)} answers`,
          tag: i === last && partial ? 'in progress' : '',
          href: entry.href,
        },
      }))
      // At most about seven labels, and always the newest day.
      .filter(
        ({ i }) =>
          n <= 7 || (i % every === 0 && i < n - every / 2) || i === last,
      )
      .map(({ label }) => label),
  };
}
