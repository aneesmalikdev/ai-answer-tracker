import type { BrandDetailResponse } from '@tracker/core';
import { BrandName } from '@/components/brand-name';
import { Bar, RateCell } from '@/components/cells';
import { Section } from '@/components/section';
import { ordinal } from '@/lib/brand';
import { THIN, count, percent } from '@/lib/format';

/**
 * How often the brand was the first tracked brand named, the second, and so
 * on. The bars compare the positions with each other; the share beside each
 * count is of the answers that name the brand.
 */
export function Positions({
  positions,
  mentions,
}: {
  positions: BrandDetailResponse['positions'];
  /** The answers that name the brand. */
  mentions: number;
}) {
  const most = Math.max(0, ...positions.map((entry) => entry.answers));
  return (
    <Section
      title="Position in the answer"
      description={`How often it was the first tracked brand named, the second, and so on, over the ${count(mentions)} answers that name it.`}
    >
      {positions.length > 0 ? (
        <table className="t">
          <thead>
            <tr>
              <th scope="col" className="l">
                Position
              </th>
              <th scope="col" className="l" style={{ width: '55%' }}>
                <span style={{ position: 'absolute', left: '-999em' }}>
                  Bar
                </span>
              </th>
              <th scope="col">
                Answers<small>of {count(mentions)}</small>
              </th>
            </tr>
          </thead>
          <tbody>
            {positions.map((entry) => (
              <tr key={entry.position}>
                <td className="l">{ordinal(entry.position)}</td>
                <td>
                  <Bar
                    width={most > 0 ? entry.answers / most : 0}
                    style={{ width: '100%', height: 10, margin: '4px 0 0' }}
                  />
                </td>
                <td>
                  <span className="num">{count(entry.answers)}</span>
                  <span className="n">
                    {mentions > 0 ? percent(entry.answers / mentions) : '–'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="cap" style={{ margin: 0 }}>
          No answer in this date range names it, so it has no position.
        </p>
      )}
    </Section>
  );
}

/** The other brands that the answers naming this brand name most often. */
export function Together({
  name,
  together,
  mentions,
  domains,
  brandHref,
}: {
  name: string;
  together: BrandDetailResponse['together'];
  /** The answers that name the brand. */
  mentions: number;
  /** The site of each brand, for its logo. */
  domains: Map<number, string | null>;
  brandHref: (brandId: number) => string;
}) {
  return (
    <Section
      title="Named in the same answers"
      description={`Of the ${count(mentions)} answers that name ${name}, the share that also name each of these brands.`}
    >
      {together.length > 0 ? (
        <table className="t">
          <thead>
            <tr>
              <th scope="col" className="l">
                Brand
              </th>
              {/* One sample for the column: a thin one is marked here. */}
              <th scope="col" className={mentions < THIN ? 'thin' : undefined}>
                Also named<small>of {count(mentions)} answers</small>
              </th>
            </tr>
          </thead>
          <tbody>
            {together.map((entry) => (
              <tr key={entry.brandId}>
                <td className="l">
                  <BrandName
                    id={entry.brandId}
                    name={entry.name}
                    domain={domains.get(entry.brandId)}
                    href={brandHref(entry.brandId)}
                  />
                </td>
                <RateCell rate={entry.rate} shared quiet bar="under" />
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="cap" style={{ margin: 0 }}>
          No answer in this date range names it together with another tracked
          brand.
        </p>
      )}
    </Section>
  );
}
