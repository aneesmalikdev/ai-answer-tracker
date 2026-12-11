import type { EngineId } from '@tracker/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BrandDays } from '@/components/brand/days';
import { BrandExamples } from '@/components/brand/examples';
import { BrandFacts } from '@/components/brand/facts';
import { Positions, Together } from '@/components/brand/positions';
import { BrandPrompts } from '@/components/brand/prompts';
import { BrandReading } from '@/components/brand/readings';
import { BrandSources } from '@/components/brand/sources';
import { BrandVisibility } from '@/components/brand/visibility';
import { Logo } from '@/components/logo';
import { PageShell } from '@/components/page-shell';
import { PageTitle } from '@/components/page-title';
import { Section } from '@/components/section';
import {
  getBrandDetail,
  getBrands,
  getPerception,
  getProject,
  getPrompts,
  getSources,
  withQuery,
} from '@/lib/api';
import { count } from '@/lib/format';
import { fullDay } from '@/lib/overview';
import { toId, toRange } from '@/lib/params';
import { readZone } from '@/lib/zone-server';
import { today } from '@/lib/range';

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The brand's name in the tab. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const brandId = toId((await params).id);
  if (brandId === undefined) return { title: 'Tracked brand' };
  const project = await getProject();
  const brands = await getBrands(project.id);
  const brand = brands.items.find((item) => item.id === brandId);
  return { title: brand?.name ?? 'Tracked brand' };
}

export default async function BrandPage({ params, searchParams }: Props) {
  const brandId = toId((await params).id);
  if (brandId === undefined) notFound();
  const range = toRange(await searchParams);

  const project = await getProject();
  const zone = await readZone();
  const [detail, brandList, perception, sources, promptList] =
    await Promise.all([
      getBrandDetail(project.id, brandId, range),
      getBrands(project.id),
      getPerception(project.id, range),
      getSources(project.id, range, brandId),
      getPrompts(project.id),
    ]);
  if (!detail) notFound();

  const { brand, overall } = detail;
  const listed = brandList.items.find((item) => item.id === brandId);
  const brands = new Map(
    brandList.items.map((item) => [
      item.id,
      { name: item.name, domain: item.domain },
    ]),
  );
  const domains = new Map(
    brandList.items.map((item) => [item.id, item.domain]),
  );
  const read = perception.brands.find((item) => item.brandId === brandId);
  const mentions = overall.mentionRate.count;
  const prompts = promptList.items.filter((prompt) => prompt.active).length;

  const brandHref = (id: number) => withQuery(`/brands/${id}`, range);
  const answersHref = (engineId?: EngineId) =>
    withQuery('/responses', { ...range, brandId, engineId });

  return (
    <PageShell range={detail.range} computedAt={detail.generatedAt} zone={zone}>
      <PageTitle
        title={brand.name}
        crumb={
          <>
            <Link href={withQuery('/', range)}>Overview</Link> / Tracked brand
          </>
        }
        logo={<Logo name={brand.name} domain={brand.domain} size="lg" />}
        style={{ fontSize: 'clamp(28px,4vw,40px)', lineHeight: 1.15 }}
      />
      <BrandFacts
        brand={brand}
        rank={detail.rank}
        trackedSince={listed?.createdAt}
        promotion={listed?.promotion ?? null}
        zone={zone}
      />

      <Section
        title="Visibility"
        description={
          <>
            Six numbers counted from the answers, for all engines together and
            for each engine.{' '}
            {mentions > 0 ? (
              <Link href={answersHref()}>
                Open the {count(mentions)}{' '}
                {mentions === 1 ? 'answer that names' : 'answers that name'}{' '}
                {brand.name}
              </Link>
            ) : (
              `No answer in this date range names ${brand.name}`
            )}
            .
          </>
        }
      >
        <BrandVisibility
          detail={detail}
          engines={detail.engines}
          answersHref={answersHref}
        />
      </Section>

      <Section
        title="Mention rate per day"
        description="All engines together (the heavy line) and each engine. An engine with no answers on a day has no point there: the line has a gap, not a zero."
      >
        <BrandDays
          byDay={detail.byDay}
          engines={detail.engines}
          full={fullDay(prompts, detail.engines.length)}
          today={today(zone)}
          dayHref={(day) => withQuery('/responses', { from: day, to: day })}
          answersHref={(day, engineId) =>
            withQuery('/responses', { brandId, engineId, from: day, to: day })
          }
        />
      </Section>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,400px),1fr))',
          gap: '0 16px',
        }}
      >
        <Positions positions={detail.positions} mentions={mentions} />
        <Together
          name={brand.name}
          together={detail.together}
          mentions={mentions}
          domains={domains}
          brandHref={brandHref}
        />
      </div>

      <BrandPrompts
        brandId={brandId}
        name={brand.name}
        prompts={detail.prompts}
        brands={brands}
        promptHref={(id) => withQuery(`/prompts/${id}`, range)}
        brandHref={brandHref}
      />

      <Section
        title="How the answers speak about it"
        description="The role and tone of each mention, the strengths the answers give it, and what they say it suits."
      >
        {read ? (
          <BrandReading perception={read} models={perception.stage.models} />
        ) : (
          <p className="cap" style={{ margin: 0 }}>
            The model stage has no reading of this brand in this date range.
          </p>
        )}
      </Section>

      {sources ? (
        <BrandSources
          name={brand.name}
          sources={sources}
          engines={detail.byEngine.map((entry) => ({
            id: entry.engineId,
            answers: entry.mentionRate.count,
          }))}
          owners={new Map(brandList.items.map((item) => [item.id, item.name]))}
          sourcesHref={withQuery('/sources', { ...range, brandId })}
          brandHref={brandHref}
        />
      ) : null}

      <BrandExamples examples={detail.examples} />
    </PageShell>
  );
}
