import type { BrandDetailResponse, EngineId, EngineRef } from '@tracker/core';
import { MeanCell, RateCell } from '@/components/cells';
import { EngineName } from '@/components/engine-name';
import { Subheading } from '@/components/section';
import { FigureTile } from '@/components/stat-tile';
import { mean, rate } from '@/lib/format';

/**
 * The six visibility numbers of the brand: as tiles for all engines together,
 * and as a table with one row per engine. A brand without a site has no cited
 * rate: a site that is not known cannot be cited.
 */
export function BrandVisibility({
  detail,
  engines,
  answersHref,
}: {
  detail: BrandDetailResponse;
  engines: EngineRef[];
  /** The answers that name the brand, of all engines or of one. */
  answersHref: (engineId?: EngineId) => string;
}) {
  const { overall } = detail;
  const hasSite = detail.brand.domain !== null;
  const citedWhy = hasSite ? 'no mentions' : 'no site known';
  const byId = new Map(engines.map((engine) => [engine.id, engine]));

  return (
    <>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(165px,1fr))',
          gap: 10,
        }}
      >
        <FigureTile
          label="Mention rate"
          view={rate(overall.mentionRate)}
          href={answersHref()}
          note="answers that name it"
        />
        <FigureTile
          label="Average position"
          view={mean(overall.averagePosition, {
            digits: 2,
            why: 'no mentions',
          })}
          note="over answers that name it; lower is earlier"
        />
        <FigureTile
          label="First-place share"
          view={rate(overall.firstPlaceShare)}
          note="of answers naming any tracked brand"
        />
        <FigureTile
          label="Share of voice"
          view={rate(overall.shareOfVoice)}
          note="of all brands’ mentions"
        />
        <FigureTile
          label="Top-three rate"
          view={rate(overall.topThreeRate, { why: 'no mentions' })}
          note="of answers that name it"
        />
        <FigureTile
          label="Own site cited"
          view={rate(hasSite ? overall.citedRate : null, { why: citedWhy })}
          note="of answers that name it"
        />
      </div>
      <Subheading>Per engine</Subheading>
      <div className="tw">
        <table className="t">
          <thead>
            <tr>
              <th scope="col" className="l pin">
                Engine
              </th>
              <th scope="col">
                Mention rate<small>named in / engine&apos;s answers</small>
              </th>
              <th scope="col">Average position</th>
              <th scope="col">
                Named first<small>first / answers naming a brand</small>
              </th>
              <th scope="col">
                Share of voice<small>its / all mentions</small>
              </th>
              <th scope="col">
                In the top three<small>of its mentions</small>
              </th>
              <th scope="col">
                Own site cited<small>of its mentions</small>
              </th>
            </tr>
          </thead>
          <tbody>
            {detail.byEngine.map((entry) => {
              const engine = byId.get(entry.engineId);
              return (
                <tr key={entry.engineId}>
                  <td className="l pin">
                    <EngineName
                      id={entry.engineId}
                      {...(engine
                        ? { label: engine.label, model: engine.model }
                        : {})}
                      under
                    />
                  </td>
                  <RateCell
                    rate={entry.mentionRate}
                    href={answersHref(entry.engineId)}
                  />
                  <MeanCell
                    mean={entry.averagePosition}
                    digits={2}
                    why="no mentions"
                  />
                  <RateCell rate={entry.firstPlaceShare} />
                  <RateCell rate={entry.shareOfVoice} />
                  <RateCell rate={entry.topThreeRate} why="no mentions" />
                  <RateCell
                    rate={hasSite ? entry.citedRate : null}
                    why={citedWhy}
                  />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
