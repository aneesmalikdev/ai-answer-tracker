import type { CSSProperties, ReactNode } from 'react';

/**
 * The block for anything a language model judged, as opposed to what was
 * counted: a violet tint, a hatched edge on the left, and the tag. Sentiment,
 * role, strengths, "best for", the quote, and the list of products that are
 * not tracked always sit inside one. Lime is not used inside it.
 */
export function Reading({
  tag = 'Read by a language model',
  compact = false,
  children,
  style,
}: {
  /** "Listed by a language model", "Not read yet". */
  tag?: string;
  /** The smaller padding, for a block inside a tile. */
  compact?: boolean;
  children?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div
      className="rd"
      style={compact ? { padding: '10px 12px', ...style } : style}
    >
      <span className="rdl">{tag}</span>
      {children}
    </div>
  );
}
