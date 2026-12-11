import type { EngineId } from '@tracker/core';
import { EmptyState } from '@/components/empty-state';
import { BrandTable } from '@/components/overview/brand-table';
import { Glance } from '@/components/overview/glance';
import { Hero } from '@/components/overview/hero';
import { HighlightChart } from '@/components/overview/highlight-chart';
import { NotTracked } from '@/components/overview/not-tracked';
import { Pairs } from '@/components/overview/pairs';
import { BrandReadings } from '@/components/overview/readings';
import { PageShell } from '@/components/page-shell';
import { Section } from '@/components/section';
import {
  getBrands,
  getCoMentions,
  getEngines,
  getPerception,
  getPipeline,
  getProject,
  getPrompts,
  getVisibility,
  getVolatility,
  withQuery,
} from '@/lib/api';
import { count } from '@/lib/format';
import {
  DEFAULT_SORT,
  brandRows,
  dayChart,
  fullDay,
  highlightQuery,
  inProgress,
  nextSort,
  sortQuery,
  sortRows,
  toHighlighted,
  toSort,
  toggleHighlighted,
  type Sort,
  type SortColumn,
} from '@/lib/overview';
import { toRange } from '@/lib/params';
import { readZone } from '@/lib/zone-server';
import { today } from '@/lib/range';

/** What the sentence above the brand table calls each column. */
const COLUMN_NAMES: Record<SortColumn, string> = {
  brand: 'name',
  mention: 'mention rate',
  position: 'average position',
  first: 'the share of answers that name it first',
  voice: 'share of voice',
  top3: 'the share of its mentions in the top three',
  cited: 'how often its own site is cited',
  openai: 'mention rate on OpenAI',
  anthropic: 'mention rate on Anthropic',
  google: 'mention rate on Gemini',
  perplexity: 'mention rate on Perplexity',
};

/** "Ordered by average position, lowest first". The default has no ending. */
function orderText(sort: Sort): string {
  const name = COLUMN_NAMES[sort.column];
  if (sort.column === DEFAULT_SORT.column && sort.dir === DEFAULT_SORT.dir) {
    return `Ordered by ${name}`;
  }
  if (sort.column === 'brand') {
    return `Ordered by ${name}, ${sort.dir === 'asc' ? 'A to Z' : 'Z to A'}`;
  }
  return `Ordered by ${name}, ${sort.dir === 'asc' ? 'lowest' : 'highest'} first`;
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const range = toRange(query);
  const project = await getProject();
  const zone = await readZone();
  const [
    visibility,
    volatility,
    pipeline,
    profiles,
    perception,
    comentions,
    brandList,
    promptList,
  ] = await Promise.all([
    getVisibility(project.id, range),
    getVolatility(project.id, range),
    getPipeline(project.id, range),
    getEngines(project.id, range),
    getPerception(project.id, range),
    getCoMentions(project.id, range),
    getBrands(project.id),
    getPrompts(project.id),
  ]);

  const rows = brandRows(visibility.brands, brandList.items);
  const domains = new Map(rows.map((row) => [row.brandId, row.domain]));
  const ordered = rows.map((row) => row.brandId);
  const answers = visibility.days.reduce((sum, d) => sum + d.answers, 0);
  const answersOf = new Map(
    profiles.byEngine.map((entry) => [entry.engineId, entry.answers]),
  );
  const engines = visibility.engines.map((engine) => ({
    ...engine,
    answers: answersOf.get(engine.id) ?? 0,
  }));
  const prompts = promptList.items.filter((prompt) => prompt.active).length;
  const full = fullDay(prompts, engines.length);
  const now = today(zone);
  const progress = inProgress(visibility.days, full, now);

  // The order of the table and the highlighted brands live in the address.
  const sort = toSort(query);
  const chosen = toHighlighted(query.hl, ordered);
  const address = (next: Sort, highlighted: number[], hash: string) =>
    withQuery('/', {
      ...range,
      ...sortQuery(next),
      hl: highlightQuery(highlighted, ordered),
    }) + hash;
  const brandHref = (brandId: number) => withQuery(`/brands/${brandId}`, range);
  const answersHref = (brandId: number, engineId?: EngineId) =>
    withQuery('/responses', { ...range, brandId, engineId });
  const dayHref = (day: string, brandId?: number) =>
    withQuery('/responses', { brandId, from: day, to: day });

  const chart = dayChart(
    rows.map((row) => {
      const index = chosen.indexOf(row.brandId);
      return {
        name: row.name,
        color: String(index + 1),
        highlighted: index >= 0,
        values: row.byDay.map((entry) => entry.mentionRate),
      };
    }),
    visibility.days.map((entry) => ({ ...entry, href: dayHref(entry.day) })),
    full,
    now,
  );

  return (
    <PageShell
      range={visibility.range}
      computedAt={visibility.generatedAt}
      zone={zone}
    >
      <Hero
        projectName={project.name}
        computedAt={visibility.generatedAt}
        zone={zone}
        volatility={volatility}
        prompts={prompts}
        range={range}
      />
      <Glance
        answers={answers}
        calls={pipeline.overall.calls}
        engines={engines}
        days={visibility.days}
        full={full}
        progress={progress}
        prompts={prompts}
        brands={rows}
        range={range}
      />

      <Section
        id="brands"
        title="Tracked brands"
        description={
          <>
            How often the answers name each brand, and where in the answer.{' '}
            {orderText(sort)}, which is a description and not a judgement.
            Select a column heading to sort; a count opens the answers behind
            it.
          </>
        }
      >
        {rows.length > 0 ? (
          <BrandTable
            rows={sortRows(rows, sort)}
            sort={sort}
            engines={engines}
            sortHref={(column) =>
              address(nextSort(sort, column), chosen, '#brands')
            }
            brandHref={brandHref}
            answersHref={answersHref}
          />
        ) : (
          <EmptyState title="No brand is tracked yet.">
            The table fills once the project has brands.
          </EmptyState>
        )}
      </Section>

      <Section
        id="per-day"
        title="Mention rate per day"
        description={
          <>
            The share of a day&apos;s answers that name the brand, all engines
            together. Up to five brands are highlighted; the others stay in
            grey. A full day is {count(full)} answers, a day with fewer says so
            {progress ? ', and the newest day is still in progress' : ''}.
          </>
        }
      >
        {visibility.days.length > 0 ? (
          <HighlightChart
            rows={rows}
            chosen={chosen}
            chart={chart}
            days={visibility.days}
            open={typeof query.hl === 'string'}
            toggleHref={(brandId) => {
              const next = toggleHighlighted(chosen, brandId);
              return next ? address(sort, next, '#per-day') : null;
            }}
            brandHref={brandHref}
            dayHref={(brandId, day) => dayHref(day, brandId)}
          />
        ) : (
          <EmptyState title="No answers in this date range.">
            The chart draws one point per day that has answers.
          </EmptyState>
        )}
      </Section>

      <Section
        title="How the answers speak about the brands"
        description="The role an answer gives a brand, and the tone it takes. The table shows the mix of roles and states the cautioned, mixed, and negative readings as counts."
      >
        <BrandReadings
          perception={perception}
          domains={domains}
          brandHref={brandHref}
        />
      </Section>

      <NotTracked perception={perception} engines={engines} />

      <Pairs comentions={comentions} domains={domains} brandHref={brandHref} />
    </PageShell>
  );
}
