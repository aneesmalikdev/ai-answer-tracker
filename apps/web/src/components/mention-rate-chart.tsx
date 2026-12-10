'use client';

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { MAX_SERIES, type ChartPoint, type ChartSeries } from '@/lib/chart';

const COLORS = [
  'var(--series-1)',
  'var(--series-2)',
  'var(--series-3)',
  'var(--series-4)',
  'var(--series-5)',
];

/** Mention rate per day, one line per brand. The page prints the same values as a table. */
export function MentionRateChart({
  series,
  points,
}: {
  series: ChartSeries[];
  points: ChartPoint[];
}) {
  return (
    <div
      className="h-72 w-full text-xs"
      role="img"
      aria-label={`Line chart of the mention rate per day for ${series.map((line) => line.name).join(', ')}. The table below holds the same numbers.`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={points}
          // The chart is one image to a screen reader; the table carries the values.
          accessibilityLayer={false}
          margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis
            dataKey="label"
            stroke="var(--chart-axis)"
            tick={{ fill: 'var(--muted-foreground)' }}
            tickLine={false}
            padding={{ left: 24, right: 24 }}
          />
          <YAxis
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            unit="%"
            width={44}
            axisLine={false}
            tickLine={false}
            tick={{ fill: 'var(--muted-foreground)' }}
          />
          <Tooltip
            formatter={(value) => `${value}%`}
            cursor={{ stroke: 'var(--chart-axis)' }}
            contentStyle={{
              background: 'var(--popover)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              color: 'var(--popover-foreground)',
            }}
            itemStyle={{ color: 'var(--popover-foreground)' }}
          />
          <Legend
            iconType="plainline"
            formatter={(name) => (
              <span style={{ color: 'var(--foreground)' }}>{name}</span>
            )}
          />
          {series.slice(0, MAX_SERIES).map((line, index) => (
            <Line
              key={line.key}
              dataKey={line.key}
              name={line.name}
              type="linear"
              stroke={COLORS[index]}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              // A dot per day, ringed in the card's colour so crossing lines stay apart.
              dot={{
                r: 4,
                fill: COLORS[index],
                stroke: 'var(--card)',
                strokeWidth: 2,
              }}
              activeDot={{ r: 6, stroke: 'var(--card)', strokeWidth: 2 }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
