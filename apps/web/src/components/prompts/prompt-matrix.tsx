import type {
  BrandListItem,
  PromptsResponse,
  VolatilityResponse,
} from '@tracker/core';
import Link from 'next/link';
import { BrandName } from '@/components/brand-name';
import { RateCell } from '@/components/cells';
import { HeatCell } from '@/components/heat-cell';
import { withQuery } from '@/lib/api';
import { THIN, count, plural } from '@/lib/format';
import type { DateRange } from '@/lib/params';
import { cx } from '@/lib/utils';

/**
 * Prompts down, every tracked brand across: each cell is the share of the
 * prompt's answers that name the brand, and opens those answers. The prompt
 * column stays in place while the brands scroll sideways.
 */
export function PromptMatrix({
  matrix,
  byPrompt,
  brands,
  numbers,
  range,
  allThin,
  rowSamples,
  groupsThin,
}: {
  matrix: PromptsResponse;
  /** Each prompt's volatility. A prompt with no repeated question has none. */
  byPrompt: VolatilityResponse['byPrompt'];
  brands: Map<number, BrandListItem>;
  /** The number each prompt is shown with. */
  numbers: Map<number, number>;
  range: DateRange;
  /** A notice above says every value is thin: no mark on a row or a cell. */
  allThin: boolean;
  /** The prompts differ in answers, so each row prints its own sample. */
  rowSamples: boolean;
  /** Every disagreement rate is thin: one mark in the column header. */
  groupsThin: boolean;
}) {
  const names = new Map(matrix.brands.map((b) => [b.brandId, b.name]));
  return (
    <div className="tw">
      <table className="t" style={{ width: 'auto' }}>
        <thead>
          <tr>
            <th scope="col" className="l pin">
              Prompt
              <small>
                {rowSamples ? 'number, text, answers' : 'number and text'}
              </small>
            </th>
            <th scope="col" className={groupsThin && !allThin ? 'thin' : ''}>
              Disagreement<small>groups / groups with 2+ answers</small>
            </th>
            {matrix.brands.map((brand) => (
              <th
                key={brand.brandId}
                scope="col"
                className="hx"
                style={{ padding: '4px 0 6px', textAlign: 'center' }}
              >
                <BrandName
                  id={brand.brandId}
                  name={brand.name}
                  domain={brands.get(brand.brandId)?.domain}
                  href={withQuery(`/brands/${brand.brandId}`, range)}
                  className="vh"
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.prompts.map((prompt) => {
            const volatility = byPrompt.find(
              (item) => item.promptId === prompt.promptId,
            );
            return (
              <tr key={prompt.promptId}>
                <td
                  className={cx(
                    'l w pin',
                    !allThin && prompt.answers < THIN && 'thin',
                  )}
                >
                  <Link
                    className="clamp"
                    href={withQuery(`/prompts/${prompt.promptId}`, range)}
                    title={prompt.text}
                  >
                    <span className="mono cap">
                      {numbers.get(prompt.promptId) ?? prompt.promptId}
                    </span>{' '}
                    {prompt.text}
                  </Link>
                  {rowSamples ? (
                    <span className="n">
                      {plural(prompt.answers, 'answer')}
                    </span>
                  ) : null}
                </td>
                <RateCell
                  rate={volatility?.disagreementRate}
                  why="no repeated question yet"
                  quiet={allThin || groupsThin}
                />
                {prompt.cells.map((cell) => {
                  const name = names.get(cell.brandId) ?? 'Brand';
                  return (
                    <HeatCell
                      key={cell.brandId}
                      rate={cell.mentionRate}
                      href={withQuery('/responses', {
                        ...range,
                        promptId: prompt.promptId,
                        brandId: cell.brandId,
                      })}
                      title={`${name}: ${count(cell.mentionRate.count)} of ${count(cell.mentionRate.n)} answers`}
                    />
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
