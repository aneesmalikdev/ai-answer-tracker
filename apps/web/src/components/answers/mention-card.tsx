import type { ResponseDetail, ResponseMention } from '@tracker/core';
import { Badge } from '@/components/badge';
import { BrandName } from '@/components/brand-name';
import { Reading } from '@/components/reading';
import { withQuery } from '@/lib/api';
import { words } from '@/lib/answers';
import { NONE } from '@/lib/format';
import type { DateRange } from '@/lib/params';

/** Whether the answer cites the brand's own site; a brand can have no site. */
function OwnSite({
  cited,
  noSite,
}: {
  cited: boolean;
  /** The brand has no site on record, so there was nothing to cite. */
  noSite: boolean;
}) {
  if (cited) return <Badge kind="yes">Own site cited</Badge>;
  if (noSite) {
    return (
      <span className="nd">
        <span className="num">{NONE}</span>{' '}
        <span className="cap mono">no site known</span>
      </span>
    );
  }
  return <Badge kind="no">Own site not cited</Badge>;
}

/** What the model stage said about one mention, with its quote as evidence. */
function MentionReading({
  reading,
}: {
  reading: NonNullable<ResponseMention['reading']>;
}) {
  return (
    <Reading compact>
      <dl
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))',
          gap: '6px 16px',
          margin: '8px 0 0',
          fontSize: 13,
        }}
      >
        <div>
          <dt className="cap">Role</dt>
          <dd style={{ margin: 0, fontWeight: 600 }}>{words(reading.role)}</dd>
        </div>
        <div>
          <dt className="cap">Sentiment</dt>
          <dd style={{ margin: 0, fontWeight: 600 }}>
            {words(reading.sentiment)}
          </dd>
        </div>
        <div>
          <dt className="cap">Strengths</dt>
          <dd style={{ margin: 0 }}>
            {reading.strengths.length > 0
              ? reading.strengths.map(words).join(', ')
              : 'none listed'}
          </dd>
        </div>
        {reading.bestFor ? (
          <div>
            <dt className="cap">Best for</dt>
            <dd style={{ margin: 0 }}>&ldquo;{reading.bestFor}&rdquo;</dd>
          </div>
        ) : null}
      </dl>
      {reading.evidence ? (
        <>
          <blockquote style={{ marginTop: 10, fontSize: 13.5 }}>
            &ldquo;{reading.evidence}&rdquo;
          </blockquote>
          <p className="cap" style={{ margin: '4px 0 0' }}>
            Evidence: this quote is found word for word in the answer.
          </p>
        </>
      ) : (
        <p className="cap" style={{ margin: '10px 0 0' }}>
          {NONE} No quote. The model&apos;s quote was not found in the
          answer&apos;s text, so it was dropped; this reading cannot be checked.
        </p>
      )}
    </Reading>
  );
}

/**
 * One tracked brand in one answer: the counted facts (position, the line of
 * the first mention, own site cited, times named) and, in its own block, what
 * the model read.
 */
export function MentionCard({
  mention,
  brand,
  analysis,
  range,
}: {
  mention: ResponseMention;
  /** The brand as the project lists it. Undefined when it is not in the list. */
  brand: { domain: string | null } | undefined;
  analysis: ResponseDetail['analysis'];
  range: DateRange;
}) {
  return (
    <div className="tile" style={{ padding: '14px 16px', marginTop: 8 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '6px 12px',
          alignItems: 'center',
        }}
      >
        <span className="mono" style={{ fontWeight: 700, width: 18 }}>
          {mention.position}
        </span>
        <BrandName
          id={mention.brandId}
          name={mention.name}
          domain={brand?.domain}
          href={withQuery(`/brands/${mention.brandId}`, range)}
          style={{ fontWeight: 600 }}
        />
        <OwnSite
          cited={mention.cited}
          noSite={brand !== undefined && brand.domain === null}
        />
        <span className="cap mono">named {mention.occurrences}×</span>
      </div>
      <p
        className="mono"
        style={{
          margin: '8px 0 10px',
          fontSize: 12.5,
          lineHeight: 1.6,
          overflowWrap: 'anywhere',
        }}
      >
        {mention.snippet}
      </p>
      {mention.reading ? (
        <MentionReading reading={mention.reading} />
      ) : analysis?.status === 'failed' ? (
        <Reading compact tag="Not read">
          <p className="cap" style={{ margin: '6px 0 0' }}>
            The model stage could not read this answer. The counted facts above
            are complete.
          </p>
        </Reading>
      ) : (
        <Reading compact tag="Not read yet">
          <p className="cap" style={{ margin: '6px 0 0' }}>
            {analysis
              ? 'The model stage has not read this mention yet. The counted facts above are complete.'
              : 'The model stage has not reached this answer. The counted facts above are complete.'}
          </p>
        </Reading>
      )}
    </div>
  );
}
