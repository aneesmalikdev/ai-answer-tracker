import type { Metadata } from 'next';
import Link from 'next/link';
import { ProfileTable } from '@/components/engines/profile-table';
import {
  AgreementTable,
  EngineReadings,
  MentionRateTable,
  VolatilityTable,
} from '@/components/engines/tables';
import { ThinNotice } from '@/components/notice';
import { PageShell } from '@/components/page-shell';
import { PageTitle } from '@/components/page-title';
import { Section } from '@/components/section';
import {
  getBrands,
  getEngines,
  getPerception,
  getProject,
  getVisibility,
  getVolatility,
  withQuery,
} from '@/lib/api';
import { ENGINES } from '@/lib/engines';
import { mostCitations, thinEnginesNotice } from '@/lib/engines-page';
import { toRange } from '@/lib/params';
import { readZone } from '@/lib/zone-server';

export const metadata: Metadata = { title: 'Engines' };

/** How many engines there are, as a word in a sentence. */
const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];

export default async function EnginesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const range = toRange(await searchParams);
  const project = await getProject();
  const zone = await readZone();
  const [profile, volatility, visibility, perception, brandList] =
    await Promise.all([
      getEngines(project.id, range),
      getVolatility(project.id, range),
      getVisibility(project.id, range),
      getPerception(project.id, range),
      getBrands(project.id),
    ]);
  const brands = new Map(brandList.items.map((brand) => [brand.id, brand]));
  const answers = new Map(
    profile.byEngine.map((item) => [item.engineId, item.answers]),
  );
  const notice = thinEnginesNotice(profile.byEngine);
  const top = mostCitations(profile.byEngine);
  const engineCount = profile.engines.length;

  return (
    <PageShell
      range={profile.range}
      computedAt={profile.generatedAt}
      zone={zone}
    >
      <PageTitle title="Engines">
        How do the {NUMBER_WORDS[engineCount] ?? engineCount} engines differ?
        Each is called through its provider&rsquo;s API with web search on.
        These are not the consumer apps, and the answers can differ from what a
        person sees there.
      </PageTitle>
      <section>
        {notice ? <ThinNotice>{notice}</ThinNotice> : null}
        <ProfileTable engines={profile.engines} profiles={profile.byEngine} />
        <p className="cap" style={{ margin: '10px 0 0', maxWidth: '84ch' }}>
          Sources per answer are not like for like, so this row is not a
          ranking. For Perplexity the list holds every search result it
          retrieved; for the others, only what the answer cites.{' '}
          {top ? (
            <>
              {ENGINES[top].name} supplies most citations on the{' '}
              <Link href={withQuery('/sources', range)}>Sources</Link>{' '}
              page.{' '}
            </>
          ) : (
            <>
              The <Link href={withQuery('/sources', range)}>Sources</Link> page
              lists what is cited.{' '}
            </>
          )}
          Means carry no spread; their sample is the engine&rsquo;s answers in
          the first row unless the cell names another.
        </p>
      </section>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,420px),1fr))',
          gap: '0 16px',
        }}
      >
        <Section
          title="Agreement between engines"
          description="Two engines asked the same question at the same moment: how alike are the brands they name, and how often is the first brand the same (or none in both)?"
        >
          <AgreementTable pairs={profile.agreement} />
        </Section>
        <Section
          title="Volatility per engine"
          description="The same engine, the same question, the same day: how often the first brand changed, and how alike the sets of brands were. One total for the period; there is no trend to draw."
        >
          <VolatilityTable byEngine={volatility.byEngine} />
        </Section>
      </div>

      <Section
        title="Mention rate per brand and engine"
        description="The share of each engine’s answers that name the brand. The cells share one scale, 0 to 100%, so a row can be read across; a cell opens those answers."
      >
        <MentionRateTable
          engines={visibility.engines}
          answers={answers}
          rows={visibility.brands}
          brands={brands}
          range={range}
        />
      </Section>

      <Section
        title="How each engine speaks about the brands"
        description="Role and sentiment of every mention, summed over all brands per engine."
      >
        <EngineReadings
          engines={perception.engines}
          brands={perception.brands}
        />
      </Section>
    </PageShell>
  );
}
