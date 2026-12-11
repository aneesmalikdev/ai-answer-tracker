import Link from 'next/link';

export interface SegmentedItem {
  label: string;
  href: string;
  /** The choice the page shows now. */
  on?: boolean;
}

/**
 * A choice between a few views, as links in one bordered row. The address
 * holds the choice, so it needs no script.
 */
export function Segmented({
  label,
  items,
}: {
  /** What is being chosen, for a screen reader: "Counted over". */
  label: string;
  items: SegmentedItem[];
}) {
  return (
    <span className="seg" role="group" aria-label={label}>
      {items.map((item) => (
        <Link
          key={item.href}
          className={item.on ? 'on' : undefined}
          href={item.href}
          aria-current={item.on ? 'true' : undefined}
          scroll={false}
        >
          {item.label}
        </Link>
      ))}
    </span>
  );
}
