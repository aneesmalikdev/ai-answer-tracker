import type { ResponseDetail } from '@tracker/core';
import Link from 'next/link';
import { Badge } from '@/components/badge';
import { Reading } from '@/components/reading';
import { withQuery } from '@/lib/api';
import type { DateRange } from '@/lib/params';

/**
 * The products the model stage listed that the project does not track. An
 * empty list means "none" only once the stage has read the answer.
 */
export function OtherProducts({
  products,
  analysis,
  range,
}: {
  products: string[];
  analysis: ResponseDetail['analysis'];
  range: DateRange;
}) {
  if (products.length > 0) {
    return (
      <Reading compact tag="Listed by a language model">
        <p
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
            margin: '8px 0 0',
          }}
        >
          {products.map((name) => (
            <Badge key={name}>{name}</Badge>
          ))}
        </p>
        <p className="cap" style={{ margin: '8px 0 0' }}>
          Named in the answer and not tracked. They feed the{' '}
          <Link href={withQuery('/', range)}>not tracked yet</Link> list.
        </p>
      </Reading>
    );
  }
  if (analysis?.status === 'done') {
    return (
      <Reading compact tag="Listed by a language model">
        <p className="cap" style={{ margin: '8px 0 0' }}>
          None: the model found no product in this answer beyond the tracked
          brands.
        </p>
      </Reading>
    );
  }
  return (
    <Reading compact tag={analysis ? 'Not read' : 'Not read yet'}>
      <p className="cap" style={{ margin: '6px 0 0' }}>
        {analysis
          ? 'The model stage could not read this answer, so it listed nothing.'
          : 'The model stage has not reached this answer, so it has listed nothing yet.'}
      </p>
    </Reading>
  );
}
