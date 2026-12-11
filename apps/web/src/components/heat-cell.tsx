// Two cells whose background says how large a rate is. The number is always
// printed, and the whole cell is the link to the answers behind it.

import type { EngineId, Rate } from '@tracker/core';
import Link from 'next/link';
import { ENGINES } from '@/lib/engines';
import { rate } from '@/lib/format';
import { cx } from '@/lib/utils';

/** 0 for a real zero, then one step per fifth: 1 to 5. */
function step(value: number): number {
  return value === 0 ? 0 : Math.min(5, Math.ceil(value * 5));
}

/**
 * A cell of the prompt matrix: six lime steps, the percentage without its
 * sign. All cells of a matrix share one sample, so it is stated once above
 * the matrix and in `title`, not in the cell.
 */
export function HeatCell({
  rate: value,
  href,
  title,
}: {
  rate: Rate | null | undefined;
  href?: string;
  title?: string;
}) {
  const none = !value || !value.n || value.value === null;
  const className = none ? 'hc nd' : `hc q${step(value.value ?? 0)}`;
  const text = none ? '–' : Math.round((value.value ?? 0) * 100);
  return (
    <td className="hx">
      {href ? (
        <Link className={className} href={href} title={title}>
          {text}
        </Link>
      ) : (
        <span className={className} title={title}>
          {text}
        </span>
      )}
    </td>
  );
}

/**
 * A mention rate in an engine's column, tinted in the engine's colour: five
 * steps and zero. It prints the value and the count; the engine's sample is in
 * the column header (EngineHeader).
 */
export function EngineHeatCell({
  rate: value,
  engineId,
  href,
}: {
  rate: Rate | null | undefined;
  engineId: EngineId;
  href?: string;
}) {
  // Quiet: a thin engine is marked once, in its header.
  const view = rate(value, { quiet: true });
  const none = view.className === 'nd';
  const className = cx(
    'ehc',
    ENGINES[engineId].className,
    none ? 'hnd' : `v${step(view.sort)}`,
  );
  const content = (
    <>
      <span className="num">{view.value}</span>
      <span className="n">{view.count}</span>
    </>
  );
  return (
    <td className={cx('ehx', view.className)}>
      {href ? (
        <Link className={className} href={href}>
          {content}
        </Link>
      ) : (
        <span className={className}>{content}</span>
      )}
    </td>
  );
}
