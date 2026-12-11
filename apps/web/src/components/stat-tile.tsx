// Three kinds of tile. StatTile is the bordered one of the row at the top of
// the Overview: a figure, a label, a line, and a small graphic. FigureTile is
// the grey one that the other pages use for one large value with its sample.
// Fact is a grey tile with a label and a short value, for a list of details.

import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import type { ValueView } from '@/lib/format';
import { cx } from '@/lib/utils';

/** One number with its label and, under it, what it was measured on. */
export function StatTile({
  label,
  value,
  sample,
  graphic,
  href,
}: {
  label: ReactNode;
  value: ReactNode;
  /** The line under the label: the sample, or what the figure counts. */
  sample?: ReactNode;
  /** A small drawing in the corner: a split bar, day bars, logos. */
  graphic?: ReactNode;
  /** Makes the whole tile a link. */
  href?: string;
}) {
  const content = (
    <>
      <span className="sn">{value}</span>
      {graphic ? <span className="sgx">{graphic}</span> : null}
      <span className="sk">{label}</span>
      {sample ? <span className="sb">{sample}</span> : null}
    </>
  );
  return href ? (
    <Link className="st" href={href}>
      {content}
    </Link>
  ) : (
    <div className="st">{content}</div>
  );
}

/**
 * One large value on a grey tile. Give it a `view` from `rate()` or `mean()`
 * and it prints the figure, the sample line, and the thin or no-data marks.
 * Or give it `value` and `sample` for a plain count.
 */
export function FigureTile({
  label,
  view,
  value,
  sample,
  href,
  note,
  className,
  children,
}: {
  label: ReactNode;
  view?: Pick<ValueView, 'value' | 'sample' | 'className'>;
  /** A plain figure, when there is no view. */
  value?: ReactNode;
  /** The line under a plain figure. */
  sample?: ReactNode;
  /** Makes the sample line a link. */
  href?: string;
  /** A caption under the sample: what the figure means. */
  note?: ReactNode;
  /** Added to the tile: "thin", for a plain figure on a thin sample. */
  className?: string;
  /** Further lines, after the sample. */
  children?: ReactNode;
}) {
  const line = view ? view.sample : sample;
  return (
    <div className={cx('tile', view?.className, className)}>
      <div style={{ fontWeight: 600, fontSize: 13 }}>{label}</div>
      {/* `.num` carries the thin and no-data weights; a plain count has none. */}
      <div className={view ? 'big num' : 'big'}>
        {view ? view.value : value}
      </div>
      {line ? (
        href && view?.className !== 'nd' ? (
          <Link className="n" href={href}>
            {line}
          </Link>
        ) : (
          <span className="n">{line}</span>
        )
      ) : null}
      {children}
      {note ? (
        <div className="cap" style={{ marginTop: 4 }}>
          {note}
        </div>
      ) : null}
    </div>
  );
}

/** A label and its value on a grey tile. Put several inside a <dl>. */
export function Fact({
  label,
  children,
  why,
  style,
}: {
  label: ReactNode;
  children: ReactNode;
  /** A small line under the value: where it comes from, or why it is empty. */
  why?: ReactNode;
  /** For the <dd>: a monospace value, a colour. */
  style?: CSSProperties;
}) {
  return (
    <div className="tile">
      <dt className="cap">{label}</dt>
      <dd style={{ margin: 0, ...style }}>
        {children}
        {why ? <span className="n">{why}</span> : null}
      </dd>
    </div>
  );
}
