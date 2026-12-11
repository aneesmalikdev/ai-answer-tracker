import Link from 'next/link';
import type { ReactNode } from 'react';
import type { LineChartView } from '@/lib/line-chart';
import { cx } from '@/lib/utils';

/**
 * A line chart of rates per day from 0 to 100%, drawn on the server. Each
 * highlighted line has its own colour and dash; a day without answers leaves
 * a gap; the day in progress has a hatched band and hollow points. Colour
 * never stands alone, so put the same numbers in a table under it and pass
 * that table as `children`: it becomes the chart's caption.
 */
export function LineChart({
  chart,
  label,
  children,
}: {
  /** From `lineChart()` in lib/line-chart. */
  chart: LineChartView;
  /** What the chart shows, for a screen reader. */
  label: string;
  children?: ReactNode;
}) {
  return (
    <figure style={{ margin: 0 }}>
      <div className="ch" role="img" aria-label={label}>
        {chart.grid.map((line) => (
          <div key={line.label} className="gl" style={{ top: line.top }}>
            <span>{line.label}</span>
          </div>
        ))}
        {chart.band ? <div className="band" style={chart.band} /> : null}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {chart.lines.map((line, index) => (
            <path key={index} d={line.d} className={line.className} />
          ))}
        </svg>
        {chart.points.map((point) => (
          <i
            key={point.title}
            className={point.className}
            title={point.title}
            style={{ left: point.left, top: point.top }}
          />
        ))}
        {chart.labels.map((item) => {
          const content = (
            <>
              <b>{item.label}</b>
              <span className="n">{item.sample}</span>
              {item.tag ? <span className="n thin">{item.tag}</span> : null}
            </>
          );
          return item.href ? (
            <Link
              key={item.label}
              className={item.className}
              href={item.href}
              style={{ left: item.left }}
            >
              {content}
            </Link>
          ) : (
            <span
              key={item.label}
              className={item.className}
              style={{ left: item.left }}
            >
              {content}
            </span>
          );
        })}
      </div>
      {children ? <figcaption className="tw">{children}</figcaption> : null}
    </figure>
  );
}

/**
 * The line of a series as it is drawn in the chart, for the first column of
 * the table under it. `color` is the series' colour key: "1" to "5", "0", or
 * an engine id.
 */
export function Swatch({ color }: { color: string }) {
  return <i className={cx('sw', `c-${color}`)} />;
}
