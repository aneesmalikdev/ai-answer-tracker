import type { CoMentionsResponse } from '@tracker/core';
import { BrandName } from '@/components/brand-name';
import { RateCell } from '@/components/cells';
import { Section } from '@/components/section';
import { count } from '@/lib/format';

/** The pairs listed: the ones named together in the most answers. */
const PAIRS_SHOWN = 12;

/**
 * The pairs of brands that the same answers name most often. A matrix of
 * every pair would be mostly empty, so this is a ranked list.
 */
export function Pairs({
  comentions,
  domains,
  brandHref,
}: {
  comentions: CoMentionsResponse;
  /** The site of each brand, for its logo. */
  domains: Map<number, string | null>;
  brandHref: (brandId: number) => string;
}) {
  const names = new Map(
    comentions.brands.map((brand) => [brand.brandId, brand.name]),
  );
  const brands = comentions.brands.length;
  const possible = (brands * (brands - 1)) / 2;
  const occurring = comentions.pairs.length;
  // The API lists the most frequent pair first; sorting again keeps that true.
  const pairs = [...comentions.pairs]
    .sort((a, b) => b.together - a.together)
    .slice(0, PAIRS_SHOWN);
  const name = (id: number) => (
    <BrandName
      id={id}
      name={names.get(id) ?? `Brand ${id}`}
      domain={domains.get(id)}
      href={brandHref(id)}
    />
  );

  return (
    <Section
      title="Named together"
      description={
        <>
          The pairs of brands that appear in the same answers most often.
          Similarity is the answers that name both, out of the answers that name
          at least one of the two. {count(occurring)} of {count(possible)}{' '}
          possible pairs occur at all
          {occurring > PAIRS_SHOWN
            ? `; the ${PAIRS_SHOWN} most frequent are shown.`
            : '.'}
        </>
      }
    >
      {pairs.length > 0 ? (
        <div className="tw">
          <table className="t" style={{ maxWidth: 820 }}>
            <thead>
              <tr>
                <th scope="col" className="l">
                  Pair
                </th>
                <th scope="col">Answers naming both</th>
                <th scope="col">
                  Similarity<small>both / at least one</small>
                </th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((pair) => (
                <tr key={pair.brandIds.join('-')}>
                  <td className="l" style={{ whiteSpace: 'normal' }}>
                    {name(pair.brandIds[0])}{' '}
                    <span className="cap" style={{ margin: '0 6px' }}>
                      with
                    </span>{' '}
                    {name(pair.brandIds[1])}
                  </td>
                  <td>
                    <span className="num">{count(pair.together)}</span>
                  </td>
                  <RateCell rate={pair.similarity} bar="under" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="cap" style={{ margin: 0 }}>
          No answer in this date range names two tracked brands.
        </p>
      )}
    </Section>
  );
}
