// The four smaller tables of the Engines page: agreement between pairs,
// volatility per engine, mention rate per brand and engine, and the readings.

import type {
  BrandListItem,
  EngineAgreement,
  EngineId,
  EngineRef,
  PerceptionResponse,
  VisibilityResponse,
  VolatilityResponse,
} from '@tracker/core';
import { BrandName } from '@/components/brand-name';
import { MeanCell, RateCell } from '@/components/cells';
import { EngineHeader, EngineName } from '@/components/engine-name';
import { EngineHeatCell } from '@/components/heat-cell';
import { Reading } from '@/components/reading';
import {
  ReadingCells,
  ReadingHeadings,
  RoleKeys,
} from '@/components/reading-bars';
import { withQuery } from '@/lib/api';
import { count } from '@/lib/format';
import type { DateRange } from '@/lib/params';
import { reading, sumReadings } from '@/lib/readings';

const NO_GROUPS = 'no repeated question yet';

/** Each pair of engines, asked the same question at the same moment. */
export function AgreementTable({ pairs }: { pairs: EngineAgreement[] }) {
  return (
    <div className="tw">
      <table className="t">
        <thead>
          <tr>
            <th scope="col" className="l">
              Pair
            </th>
            <th scope="col">
              Set similarity<small>0 to 1</small>
            </th>
            <th scope="col">
              Same first brand<small>cases / pairs of answers</small>
            </th>
          </tr>
        </thead>
        <tbody>
          {pairs.map((pair) => (
            <tr key={pair.engines.join('-')}>
              <td className="l" style={{ whiteSpace: 'normal' }}>
                <span style={{ whiteSpace: 'nowrap' }}>
                  <EngineName id={pair.engines[0]} />
                </span>{' '}
                <span className="cap" style={{ margin: '0 6px' }}>
                  and
                </span>{' '}
                <span style={{ whiteSpace: 'nowrap' }}>
                  <EngineName id={pair.engines[1]} />
                </span>
              </td>
              <MeanCell
                mean={pair.setSimilarity}
                digits={2}
                why="no pair of answers"
              />
              <RateCell
                rate={pair.sameFirstBrand}
                bar="under"
                why="no pair of answers"
              />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same engine, the same question, the same day. */
export function VolatilityTable({
  byEngine,
}: {
  byEngine: VolatilityResponse['byEngine'];
}) {
  return (
    <div className="tw">
      <table className="t">
        <thead>
          <tr>
            <th scope="col" className="l">
              Engine
            </th>
            <th scope="col">
              Disagreement rate<small>groups / groups with 2+ answers</small>
            </th>
            <th scope="col">
              Set similarity<small>0 to 1</small>
            </th>
            <th scope="col">Answers in groups</th>
          </tr>
        </thead>
        <tbody>
          {byEngine.map((item) => (
            <tr key={item.engineId}>
              <td className="l">
                <EngineName id={item.engineId} />
              </td>
              <RateCell rate={item.disagreementRate} why={NO_GROUPS} />
              <MeanCell mean={item.setSimilarity} digits={2} why={NO_GROUPS} />
              <td>{count(item.answers)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every brand's mention rate in each engine's answers, on one scale. */
export function MentionRateTable({
  engines,
  answers,
  rows,
  brands,
  range,
}: {
  engines: EngineRef[];
  /** Each engine's answers: the sample of every cell in its column. */
  answers: Map<EngineId, number>;
  rows: VisibilityResponse['brands'];
  brands: Map<number, BrandListItem>;
  range: DateRange;
}) {
  return (
    <div className="tw">
      <table className="t" style={{ maxWidth: 900 }}>
        <thead>
          <tr>
            <th scope="col" className="l pin">
              Brand
            </th>
            {engines.map((engine) => (
              <EngineHeader
                key={engine.id}
                id={engine.id}
                answers={answers.get(engine.id) ?? 0}
                sub={`of ${count(answers.get(engine.id) ?? 0)} answers`}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const brand = brands.get(row.brandId);
            return (
              <tr key={row.brandId}>
                <td className="l pin">
                  <BrandName
                    id={row.brandId}
                    name={row.name}
                    domain={brand?.domain}
                    auto={Boolean(brand?.promotion)}
                    href={withQuery(`/brands/${row.brandId}`, range)}
                  />
                </td>
                {row.byEngine.map((cell) => (
                  <EngineHeatCell
                    key={cell.engineId}
                    rate={cell.mentionRate}
                    engineId={cell.engineId}
                    href={withQuery('/responses', {
                      ...range,
                      brandId: row.brandId,
                      engineId: cell.engineId,
                    })}
                  />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Role and sentiment of the mentions in each engine's answers, summed over
 * all brands on the server. A model's judgement, so it sits in a reading block.
 */
export function EngineReadings({
  engines,
  brands,
}: {
  engines: EngineRef[];
  brands: PerceptionResponse['brands'];
}) {
  return (
    <Reading>
      <RoleKeys style={{ margin: '6px 0 12px' }} />
      <div className="tw">
        <table className="t">
          <thead>
            <tr>
              <th scope="col" className="l pin">
                Engine
              </th>
              <ReadingHeadings />
            </tr>
          </thead>
          <tbody>
            {engines.map((engine) => {
              const sum = sumReadings(
                brands.flatMap((brand) =>
                  brand.byEngine.filter((item) => item.engineId === engine.id),
                ),
              );
              return (
                <tr key={engine.id}>
                  <td className="l pin">
                    <EngineName id={engine.id} />
                  </td>
                  <ReadingCells view={reading(sum)} />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Reading>
  );
}
