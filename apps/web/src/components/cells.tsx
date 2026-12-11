// The cells that print one measured value with its sample: a rate ("79%" over
// "202 / 256"), a mean ("2.34" over "n 256"), or a dash with the reason there
// is nothing to show. The class on the cell marks a thin sample or no data;
// design.css does the rest.

import type { Mean, Rate } from '@tracker/core';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { mean, rate, type RateView, type ValueView } from '@/lib/format';
import { cx } from '@/lib/utils';

/** The element around a value: a table cell, or a block elsewhere. */
type CellTag = 'td' | 'div' | 'span';

interface CellProps {
  /** The element to render. Default: a table cell. */
  as?: CellTag;
  /** Added to the element: "l" aligns a table cell left. */
  className?: string;
  style?: CSSProperties;
}

/**
 * A bar for a share. Under a value it is 56px wide (`.bar`); with `track` it
 * is the 84px track that sits before a mention rate (`.trk`).
 */
export function Bar({
  width,
  track = false,
  style,
  fill,
}: {
  /** A CSS width such as "63.2%", or a share from 0 to 1. */
  width: string | number;
  track?: boolean;
  style?: CSSProperties;
  /** The fill colour, in place of the lime: "var(--reading)" in a reading. */
  fill?: string;
}) {
  const size =
    typeof width === 'number'
      ? `${(Math.min(Math.max(width, 0), 1) * 100).toFixed(1)}%`
      : width;
  const inner = <i style={{ width: size, background: fill }} />;
  return track ? (
    <span className="trk" style={style}>
      {inner}
    </span>
  ) : (
    <div className="bar" style={style}>
      {inner}
    </div>
  );
}

/** The small line under a value. A link when the answers can be opened. */
function SampleLine({ text, href }: { text: ReactNode; href?: string }) {
  if (text === '' || text === null || text === undefined) return null;
  return href ? (
    <Link className="n" href={href}>
      {text}
    </Link>
  ) : (
    <span className="n">{text}</span>
  );
}

/**
 * A value that is already a view: the output of `rate()` or `mean()` from
 * lib/format, or `{ value, sample, className }` built by the page.
 */
export function ValueCell({
  view,
  href,
  bar,
  children,
  as: Tag = 'td',
  className,
  style,
}: CellProps & {
  view: Pick<ValueView, 'value' | 'sample' | 'className'> &
    Partial<Pick<RateView, 'width'>>;
  /** Makes the sample line a link to the answers behind the value. */
  href?: string;
  /** "under": a bar between the value and its sample. "track": before it. */
  bar?: 'under' | 'track';
  /** Shown after the sample line. */
  children?: ReactNode;
}) {
  const figure = <span className="num">{view.value}</span>;
  const sample = (
    <SampleLine text={view.sample} href={view.className === 'nd' ? '' : href} />
  );
  return (
    <Tag className={cx(view.className, className)} style={style}>
      {bar === 'track' ? (
        <div className="mrc">
          <Bar width={view.width ?? '0%'} track />
          {figure}
          {sample}
        </div>
      ) : (
        <>
          {figure}
          {bar === 'under' ? <Bar width={view.width ?? '0%'} /> : null}
          {sample}
        </>
      )}
      {children}
    </Tag>
  );
}

/**
 * A rate. By default the line under it is the rate's own sample, "202 / 256".
 * With `shared`, the column header states the sample and the line is the
 * count alone, "202". No data prints a dash and `why`.
 */
export function RateCell({
  rate: value,
  shared = false,
  sample,
  why,
  quiet,
  href,
  bar,
  children,
  ...cell
}: CellProps & {
  rate: Rate | null | undefined;
  shared?: boolean;
  /** The line under the value, in place of the default. "" for none. */
  sample?: string;
  /** Why there is no value: "no mentions", "no site known". */
  why?: string;
  /** The block says once that all of it is thin: no mark on this cell. */
  quiet?: boolean;
  href?: string;
  bar?: 'under' | 'track';
  children?: ReactNode;
}) {
  const view = rate(value, { why, quiet, sample });
  const shown =
    shared && sample === undefined && view.className !== 'nd'
      ? { ...view, sample: view.count }
      : view;
  return (
    <ValueCell view={shown} href={href} bar={bar} {...cell}>
      {children}
    </ValueCell>
  );
}

/** A mean. The line under it is "n 256" unless `sample` says otherwise. */
export function MeanCell({
  mean: value,
  digits,
  format,
  sample,
  why,
  quiet,
  children,
  ...cell
}: CellProps & {
  mean: Mean | null | undefined;
  /** Decimals. Default 1. */
  digits?: number;
  /** Writes the figure, in place of the decimals: `usd`, for example. */
  format?: (value: number) => string;
  sample?: string;
  why?: string;
  quiet?: boolean;
  children?: ReactNode;
}) {
  return (
    <ValueCell
      view={mean(value, { digits, format, sample, why, quiet })}
      {...cell}
    >
      {children}
    </ValueCell>
  );
}
