import type { BrandDetailResponse, BrandPromotion } from '@tracker/core';
import { Badge } from '@/components/badge';
import { Fact } from '@/components/stat-tile';
import { count, day, localDay } from '@/lib/format';

/**
 * What is known about the brand itself: its site, the names the parser
 * matches, its place by mention rate, and how it came to be tracked.
 */
export function BrandFacts({
  brand,
  rank,
  trackedSince,
  promotion,
  zone,
}: {
  brand: BrandDetailResponse['brand'];
  rank: BrandDetailResponse['rank'];
  /** When the brand was added, or undefined when the list does not hold it. */
  trackedSince?: string | undefined;
  /** What the daily rule saw when it added the brand. Null: a person did. */
  promotion: BrandPromotion | null;
  /** The reader's time zone, which the two days above are written in. */
  zone: string;
}) {
  return (
    <dl
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))',
        gap: 10,
        margin: '22px 0 0',
        fontSize: 13.5,
      }}
    >
      {brand.domain ? (
        <Fact label="Site">
          <a href={`https://${brand.domain}`} rel="noreferrer">
            {brand.domain}
          </a>
        </Fact>
      ) : (
        <Fact label="Site" why="no site known">
          –
        </Fact>
      )}
      <Fact label="Names the parser matches">
        {[brand.name, ...brand.aliases].join(', ')}
      </Fact>
      {rank.place === null ? (
        <Fact
          label="Place by mention rate"
          why="no answer in this date range names it"
        >
          –
        </Fact>
      ) : (
        <Fact
          label="Place by mention rate"
          why={`place ${count(rank.place)} of ${count(rank.of)} tracked brands`}
        >
          {rank.place === 1
            ? 'Named in the most answers'
            : `Place ${count(rank.place)}`}
        </Fact>
      )}
      {trackedSince ? (
        <Fact
          label="Tracked since"
          why={
            promotion
              ? `added automatically by the daily rule on ${day(localDay(promotion.promotedAt, zone))}, named in ${count(promotion.answers)} of ${count(promotion.sample)} answers`
              : 'added by a person'
          }
        >
          {day(localDay(trackedSince, zone))}
          {promotion ? (
            <Badge kind="auto" style={{ marginLeft: 6 }}>
              added automatically
            </Badge>
          ) : null}
        </Fact>
      ) : null}
    </dl>
  );
}
