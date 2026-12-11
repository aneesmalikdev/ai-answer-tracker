import type { EngineId, SourcesResponse } from '@tracker/core';
import Link from 'next/link';
import { EngineHeader } from '@/components/engine-name';
import { Logo } from '@/components/logo';
import { Section } from '@/components/section';
import { KIND_LABELS } from '@/lib/brand';
import { THIN, count, rate } from '@/lib/format';

/** The cited domains listed here; the Sources page has all of them. */
const DOMAINS_SHOWN = 15;

/** A rate inside a sentence: the figure, then its sample in small monospace. */
function Inline({ view }: { view: ReturnType<typeof rate> }) {
  return (
    <>
      {view.value}{' '}
      <span className="mono" style={{ fontSize: 12 }}>
        ({view.className === 'thin' ? '◌ ' : ''}
        {view.sample})
      </span>
    </>
  );
}

/**
 * What the answers that name the brand cite: how many cite anything, how many
 * citations go to a tracked brand's own site, and the most cited domains.
 */
export function BrandSources({
  name,
  sources,
  engines,
  owners,
  sourcesHref,
  brandHref,
}: {
  name: string;
  /** The sources of the answers that name the brand. */
  sources: SourcesResponse;
  /** Per engine, its answers that name the brand: the sample of its column. */
  engines: { id: EngineId; answers: number }[];
  /** The names of the tracked brands, for the owner of a domain. */
  owners: Map<number, string>;
  /** The same view on the Sources page. */
  sourcesHref: string;
  brandHref: (brandId: number) => string;
}) {
  const domains = sources.domains.slice(0, DOMAINS_SHOWN);

  if (sources.answers === 0) {
    return (
      <Section
        title="Sources in the answers that name it"
        description={`No answer in this date range names ${name}, so there are no sources to list.`}
      />
    );
  }

  return (
    <Section
      title="Sources in the answers that name it"
      description={
        <>
          <Inline view={rate(sources.citedAnswers)} /> of the{' '}
          {count(sources.answers)} answers that name {name} cite at least one
          source
          {sources.citations > 0 ? (
            <>
              ; <Inline view={rate(sources.ownSite)} /> of their{' '}
              {count(sources.citations)} citations go to a tracked brand&apos;s
              own site
            </>
          ) : null}
          .{' '}
          {sources.domains.length > DOMAINS_SHOWN
            ? `The ${DOMAINS_SHOWN} domains cited by the most of these answers; `
            : 'The domains these answers cite, the most cited first; '}
          <Link href={sourcesHref}>the full view is on the Sources page</Link>.
        </>
      }
    >
      {domains.length > 0 ? (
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
                {/* One sample for the column: a thin one is marked here. */}
                <th
                  scope="col"
                  className={sources.answers < THIN ? 'thin' : undefined}
                >
                  Answers citing it<small>of {count(sources.answers)}</small>
                </th>
                {engines.map((engine) => (
                  <EngineHeader
                    key={engine.id}
                    id={engine.id}
                    answers={engine.answers}
                    sub={`answers, of ${count(engine.answers)}`}
                    logo={false}
                  />
                ))}
              </tr>
            </thead>
            <tbody>
              {domains.map((entry) => {
                const share = rate(entry.answers, { quiet: true });
                const owner =
                  entry.brandId === null
                    ? undefined
                    : owners.get(entry.brandId);
                return (
                  <tr key={entry.domain}>
                    <td className="l pin">
                      <Logo name={entry.domain} domain={entry.domain} />
                      {entry.domain}
                    </td>
                    <td className="l">{KIND_LABELS[entry.kind]}</td>
                    <td className="l">
                      {entry.brandId !== null && owner ? (
                        <Link className="bn" href={brandHref(entry.brandId)}>
                          {owner}
                        </Link>
                      ) : null}
                    </td>
                    <td>{count(entry.citations)}</td>
                    <td className={share.className}>
                      <span className="num">{share.value}</span>
                      <span className="n">{share.count}</span>
                    </td>
                    {entry.byEngine.map((item) => (
                      <td key={item.engineId}>{count(item.answers)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="cap" style={{ margin: 0 }}>
          None of these answers cites a source.
        </p>
      )}
    </Section>
  );
}
