import type { PerceptionResponse } from '@tracker/core';
import { BrandName } from '@/components/brand-name';
import { Reading } from '@/components/reading';
import {
  ReadingCells,
  ReadingHeadings,
  RoleKeys,
} from '@/components/reading-bars';
import { reading } from '@/lib/readings';

/**
 * How the model stage read the mentions of each brand: the mix of roles, the
 * rare exceptions as counts, and net sentiment. All of it is a model's
 * judgement, so all of it sits in a reading block.
 */
export function BrandReadings({
  perception,
  domains,
  brandHref,
}: {
  perception: PerceptionResponse;
  /** The site of each brand, for its logo. */
  domains: Map<number, string | null>;
  brandHref: (brandId: number) => string;
}) {
  const all = reading(perception.overall);
  const models = perception.stage.models.join(', ');

  if (all.none) {
    return (
      <Reading tag="Not read yet">
        <p className="cap" style={{ margin: '6px 0 0', maxWidth: '84ch' }}>
          The model stage has not read any of the {all.mentions} mentions in
          this date range yet.
        </p>
      </Reading>
    );
  }

  return (
    <Reading>
      <p className="cap" style={{ margin: '6px 0 14px', maxWidth: '84ch' }}>
        A second model{models ? ` (${models})` : ''} read{' '}
        {all.coverage
          ? `${all.analysed} of the ${all.mentions} mentions; the rest wait for it`
          : `each of the ${all.analysed} mentions`}
        . These are its judgements, not counts, and it can be wrong; its quoted
        evidence is on the page of each answer. Roles overall: {all.rolesText} ·{' '}
        {all.exceptions}.
      </p>
      <RoleKeys />
      <div className="tw">
        <table className="t">
          <thead>
            <tr>
              <th scope="col" className="l pin">
                Brand
              </th>
              <ReadingHeadings />
            </tr>
          </thead>
          <tbody>
            {perception.brands.map((brand) => (
              <tr key={brand.brandId}>
                <td className="l pin">
                  <BrandName
                    id={brand.brandId}
                    name={brand.name}
                    domain={domains.get(brand.brandId)}
                    href={brandHref(brand.brandId)}
                  />
                </td>
                <ReadingCells view={reading(brand.overall)} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Reading>
  );
}
