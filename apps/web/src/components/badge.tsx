import type { CSSProperties, ReactNode } from 'react';
import { cx } from '@/lib/utils';

/**
 * The glyph and colour of a badge. A status of a call: ok ✓, failed ✕,
 * pending ○, running ◐. Own site cited: yes ●, no ○. `auto` is the dashed
 * badge of a brand the daily rule added.
 */
export type BadgeKind =
  'ok' | 'failed' | 'pending' | 'running' | 'yes' | 'no' | 'auto';

/** A small pill. Without a kind it is a plain one, for a name or a tag. */
export function Badge({
  kind,
  small = false,
  children,
  style,
}: {
  kind?: BadgeKind;
  /** The size used beside a name in a table row. */
  small?: boolean;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <span
      className={cx('badge', kind && `b-${kind}`)}
      style={small ? { fontSize: 10.5, padding: '2px 6px', ...style } : style}
    >
      {children}
    </span>
  );
}

/** The status of a call, as a glyph and the word. */
export function StatusBadge({ status }: { status: string }) {
  const known = ['ok', 'failed', 'pending', 'running'].includes(status);
  return (
    <Badge kind={known ? (status as BadgeKind) : undefined}>{status}</Badge>
  );
}

/** Marks a brand that the daily rule added to the list, not a person. */
export function AutoAddedBadge({
  children = 'auto-added',
}: {
  children?: ReactNode;
}) {
  return (
    <Badge kind="auto" small>
      {children}
    </Badge>
  );
}
