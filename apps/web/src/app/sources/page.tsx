import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BrandName } from '@/components/brand-name';
import { EmptyState } from '@/components/empty-state';
import { PageShell } from '@/components/page-shell';
import { PageTitle } from '@/components/page-title';
import { Section } from '@/components/section';
import { BrandForm } from '@/components/sources/brand-form';
import { DomainsTable } from '@/components/sources/domains-table';
import { KindBar } from '@/components/sources/kinds';
import { FigureTile } from '@/components/stat-tile';
import {
  getBrands,
  getEngines,
  getProject,
  getSources,
  getVisibility,
  withQuery,
} from '@/lib/api';
import { count, plural, rate } from '@/lib/format';
import { toId, toRange } from '@/lib/params';
import { kindSplit } from '@/lib/sources';
import { readZone } from '@/lib/zone-server';

export const metadata: Metadata = { title: 'Sources' };

export default async function SourcesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const range = toRange(query);
  // "All answers" in the form sends an empty brandId. Anything else that is
  // not an id names no brand.
  const brandId = toId(query.brandId);
  if (
    brandId === undefined &&
    query.brandId !== undefined &&
    query.brandId !== ''
  ) {
    notFound();
  }

  const project = await getProject();
  const zone = await readZone();
  // The scale of an engine's bars: its answers among the ones counted. For one
  // brand, those are the engine's answers that name the brand.
  const [sources, brandList, engineAnswers] = await Promise.all([
    getSources(project.id, range, brandId),
    getBrands(project.id),
    brandId === undefined
      ? getEngines(project.id, range).then(
          (engines) =>
            new Map(
              engines.byEngine.map((item) => [item.engineId, item.answers]),
            ),
        )
      : getVisibility(project.id, range).then(
          (visibility) =>
            new Map(
              visibility.brands
                .find((item) => item.brandId === brandId)
                ?.byEngine.map((item) => [
                  item.engineId,
                  item.mentionRate.count,
                ]),
            ),
        ),
  ]);
  if (!sources) notFound();

  const brands = new Map(brandList.items.map((brand) => [brand.id, brand]));
  const options = [...brandList.items].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const brand = sources.brand;
  const split = kindSplit(sources.kinds, sources.citations);
  const allSources = withQuery('/sources', range);

  return (
    <PageShell
      range={sources.range}
      computedAt={sources.generatedAt}
      zone={zone}
    >
      <PageTitle
        crumb={
          brand ? (
            <>
              <Link href={allSources}>Sources</Link> / Answers that name{' '}
              {brand.name}
            </>
          ) : undefined
        }
        title={
          brand ? `Sources in the answers that name ${brand.name}` : 'Sources'
        }
      >
        What do the engines cite? Every link an answer gives as a source,
        grouped by site.
        {brand ? (
          <>
            {' '}
            Counted here: only the answers that name{' '}
            <BrandName
              id={brand.brandId}
              name={brand.name}
              domain={brands.get(brand.brandId)?.domain}
              href={withQuery(`/brands/${brand.brandId}`, range)}
            />
            . <Link href={allSources}>All sources</Link>
          </>
        ) : null}
      </PageTitle>
      <section>
        <BrandForm brands={options} brandId={brand?.brandId} range={range} />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))',
            gap: 10,
            marginTop: 16,
          }}
        >
          <FigureTile
            label="Answers with at least one source"
            view={rate(sources.citedAnswers, { why: 'no answers' })}
          />
          <FigureTile
            label="Citations"
            value={count(sources.citations)}
            sample={`in ${plural(sources.answers, 'answer')}`}
          />
          <FigureTile
            label="On a tracked brand’s own site"
            view={rate(sources.ownSite, { why: 'no citations' })}
          />
        </div>
      </section>

      {!split ? (
        <Section title="Citations by kind of site">
          <EmptyState
            title={
              sources.answers === 0
                ? 'No answers in this date range.'
                : 'These answers cite no source.'
            }
          >
            {brand ? (
              <>
                See <Link href={allSources}>the sources of all answers</Link>.
              </>
            ) : (
              'Choose the whole period in the header to see every citation.'
            )}
          </EmptyState>
        </Section>
      ) : (
        <>
          <Section
            title="Citations by kind of site"
            description={
              <>
                {split.few
                  ? 'Two kinds hold nearly everything, so only those two are drawn.'
                  : '“Other” and “tracked brand” are drawn; the three other kinds share the pale end of the bar.'}{' '}
                The kind of a site comes from a short hand-made list, which is
                why most sites are &ldquo;other&rdquo;.
              </>
            }
          >
            <KindBar split={split} citations={sources.citations} />
          </Section>

          <Section
            title={
              sources.domains.length === 1
                ? 'The one domain these answers cite'
                : `The ${count(sources.domains.length)} domains cited by the most answers`
            }
            description="In that order. The split per engine matters: for Perplexity the sources are every search result it retrieved, so its counts are not like for like with the others; for Gemini the links are redirect addresses and only the domain is reliable."
          >
            <DomainsTable
              sources={sources}
              engineAnswers={engineAnswers}
              brands={brands}
              range={range}
            />
            <p className="cap" style={{ margin: '10px 0 0', maxWidth: '84ch' }}>
              Per-engine bars are the share of that engine&rsquo;s answers
              {brand ? ` that name ${brand.name}` : ''}. A link from a domain to
              the answers that cite it is not possible yet.
            </p>
            <p className="cap" style={{ margin: '6px 0 0', maxWidth: '84ch' }}>
              The engines in full:{' '}
              {sources.engines
                .map((engine) => `${engine.label} (${engine.model})`)
                .join('; ')}
              .
            </p>
          </Section>
        </>
      )}
    </PageShell>
  );
}
