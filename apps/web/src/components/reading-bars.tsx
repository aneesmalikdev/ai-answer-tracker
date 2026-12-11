// The drawings of a reading: a stacked bar for the mix of roles or sentiment,
// the key to its colours, and net sentiment as a dot on a fixed track. They
// belong inside a Reading block.

import type { CSSProperties } from 'react';
import { ValueCell } from '@/components/cells';
import type { ReadingSegment, ReadingView } from '@/lib/readings';
import { cx } from '@/lib/utils';

/**
 * A bar in parts. In a table row it is 170px wide; `wide` fills its container.
 * It also draws any other split given as segments: kinds of cited sites.
 */
export function StackBar({
  segments,
  wide = false,
  style,
}: {
  segments: Pick<ReadingSegment, 'className' | 'width' | 'label'>[];
  wide?: boolean;
  style?: CSSProperties;
}) {
  return (
    <div className={wide ? 'stk wide' : 'stk'} style={style}>
      {segments.map((segment) => (
        <i
          key={segment.className}
          className={segment.className}
          style={{ width: segment.width }}
        />
      ))}
    </div>
  );
}

/** A coloured square that explains one part of a bar: `r1`…`r4`, `s1`…`s4`. */
export function Key({ color }: { color: string }) {
  return <i className={cx('key', color)} />;
}

/** The four roles with their colours, as one line above a table. */
export function RoleKeys({ style }: { style?: CSSProperties }) {
  return (
    <p
      className="cap"
      style={{
        margin: '0 0 10px',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '4px 16px',
        ...style,
      }}
    >
      <span>
        <Key color="r1" />
        Top pick
      </span>
      <span>
        <Key color="r2" />
        Recommended
      </span>
      <span>
        <Key color="r3" />
        Mentioned
      </span>
      <span>
        <Key color="r4" />
        Cautioned
      </span>
    </p>
  );
}

/**
 * Net sentiment on a track from −1 to +1 with the middle marked. The dot is
 * hollow under 30 readings (inside an element with the class "thin") and
 * absent when nothing was read.
 */
export function NetAxis({ net }: { net: ReadingView['net'] }) {
  return (
    <div className="ax">
      <i
        className={net.className === 'nd' ? 'dot off' : 'dot'}
        style={{ left: net.left }}
      />
    </div>
  );
}

/**
 * The five cells of a row in a reading table, after the name: mentions read,
 * the role bar, the exceptions, net sentiment, and "top pick or recommended".
 * The matching headings are in READING_HEADINGS.
 */
export function ReadingCells({ view }: { view: ReadingView }) {
  return (
    <>
      <td className={view.net.className}>
        <span className="num" style={{ fontWeight: 400 }}>
          {view.analysed}
        </span>
        <span className="n">of {view.mentions}</span>
      </td>
      <td>
        <StackBar segments={view.roles} />
        <span className="n">{view.rolesText}</span>
      </td>
      <td className="l">
        <span className="n" style={{ color: 'var(--foreground)' }}>
          {view.exceptions}
        </span>
      </td>
      <td className={view.net.className}>
        <span className="num">{view.net.value}</span>
        <NetAxis net={view.net} />
      </td>
      <ValueCell view={view.recommended} />
    </>
  );
}

/** The headings for ReadingCells: put them after the heading of the name. */
export function ReadingHeadings() {
  return (
    <>
      <th scope="col">Mentions read</th>
      <th scope="col">
        Role<small>share of mentions read</small>
      </th>
      <th scope="col" className="l">
        Exceptions<small>counts</small>
      </th>
      <th scope="col">
        Net sentiment<small>−1 · 0 · +1</small>
      </th>
      <th scope="col">
        Top pick or recommended<small>of mentions read</small>
      </th>
    </>
  );
}
