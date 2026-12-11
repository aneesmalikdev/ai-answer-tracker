import { Key, StackBar } from '@/components/reading-bars';
import { count } from '@/lib/format';
import type { KindSplit } from '@/lib/sources';

/**
 * The citations by kind of site as one bar. Only "other" and "tracked brand"
 * get a part; the three small kinds are written out as counts, and the pale
 * rest of the bar is theirs.
 */
export function KindBar({
  split,
  citations,
}: {
  split: KindSplit;
  citations: number;
}) {
  return (
    <>
      <StackBar
        wide
        segments={split.drawn}
        style={{ maxWidth: 820, margin: 0 }}
      />
      <p
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '6px 28px',
          margin: '10px 0 0',
          fontSize: 13.5,
        }}
      >
        {split.drawn.map((part) => (
          <span key={part.color} style={{ whiteSpace: 'nowrap', flex: 'none' }}>
            <Key color={part.color} />
            {part.label} <b>{part.count}</b>{' '}
            <span className="cap mono">
              {part.share} of {count(citations)}
            </span>
          </span>
        ))}
      </p>
      <p className="cap" style={{ margin: '8px 0 0' }}>
        {split.few ? 'Too few to draw' : 'Not drawn, the pale end of the bar'}:{' '}
        {split.rest} ({count(split.restCount)} of {count(citations)} citations
        together{split.few ? '' : `, ${split.restShare}`}).
      </p>
    </>
  );
}
