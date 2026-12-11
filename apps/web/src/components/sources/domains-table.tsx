import type { BrandListItem, EngineId, SourcesResponse } from '@tracker/core';
import Link from 'next/link';
import { Bar, RateCell } from '@/components/cells';
import { EngineHeader } from '@/components/engine-name';
import { Logo } from '@/components/logo';
import { withQuery } from '@/lib/api';
import { THIN, count } from '@/lib/format';
import type { DateRange } from '@/lib/params';
import { KIND_LABELS, engineShare } from '@/lib/sources';

/**
 * The cited domains, the one cited by the most answers first: its kind, the
 * tracked brand that owns it, its citations, the share of answers that cite
 * it, and those answers per engine as a bar against the engine's answers.
 */
export function DomainsTable({
  sources,
  engineAnswers,
  brands,
  range,
}: {
  sources: SourcesResponse;
  /** Each engine's answers among the ones counted: the scale of its bars. */
  engineAnswers: Map<EngineId, number>;
  brands: Map<number, BrandListItem>;
  range: DateRange;
}) {
  const thin = sources.answers > 0 && sources.answers < THIN;
  return (
    <div className="tw">
      <table className="t">
        <thead>
          <tr>
            <th scope="col" className="l pin">
              Domain
            </th>
            <th scope="col" className="l">
              Kind
            </th>
            <th scope="col" className="l">
              Owned by
            </th>
            <th scope="col">Citations</th>
            <th scope="col" className={thin ? 'thin' : undefined}>
              Answers citing it<small>of {count(sources.answers)}</small>
            </th>
            {sources.engines.map((engine) => (
              <EngineHeader
                key={engine.id}
                id={engine.id}
                answers={engineAnswers.get(engine.id) ?? 0}
                sub={`answers, of ${count(engineAnswers.get(engine.id) ?? 0)}`}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {sources.domains.map((item) => {
            const owner =
              item.brandId === null ? undefined : brands.get(item.brandId);
            return (
              <tr key={item.domain}>
                <td className="l pin">
                  <Logo name={item.domain} domain={item.domain} />
                  {item.domain}
                </td>
                <td className="l">{KIND_LABELS[item.kind]}</td>
                <td className="l">
                  {owner ? (
                    <Link
                      className="bn"
                      href={withQuery(`/brands/${owner.id}`, range)}
                    >
                      {owner.name}
                    </Link>
                  ) : null}
                </td>
                <td>{count(item.citations)}</td>
                <RateCell rate={item.answers} shared quiet />
                {item.byEngine.map((cell) => {
                  const share = engineShare(
                    cell.answers,
                    engineAnswers.get(cell.engineId) ?? 0,
                  );
                  return (
                    <td key={cell.engineId}>
                      <span>{share.text}</span>
                      {share.width ? (
                        <Bar width={share.width} />
                      ) : (
                        <span className="n">no answers</span>
                      )}
                    </td>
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
