import type { EngineId, Rate } from '@tracker/core';
import Link from 'next/link';
import { MentionRateChart } from '@/components/mention-rate-chart';
import { PageTitle } from '@/components/page-title';
import { StatTile } from '@/components/stat-tile';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  getProject,
  getPrompts,
  getVisibility,
  getVolatility,
  withQuery,
} from '@/lib/api';
import { MAX_SERIES, type ChartPoint } from '@/lib/chart';
import { ENGINE_NAMES } from '@/lib/engines';
import { count, day, dayRange, percent, plural } from '@/lib/format';
import { headline } from '@/lib/headline';

/** A day with fewer answers than this share of the fullest day is marked. */
const THIN_DAY_SHARE = 0.5;

/**
 * One mention rate: the percentage, shaded by its size, over the counts it
 * comes from. The percentage links to the answers that were counted.
 */
function RateCell({
  rate,
  brandId,
  engineId,
}: {
  rate: Rate;
  brandId: number;
  engineId?: EngineId;
}) {
  if (rate.n === 0) {
    return (
      <TableCell className="text-right text-muted-foreground">
        <span aria-hidden="true">–</span>
        <span className="sr-only">No answers</span>
      </TableCell>
    );
  }
  // One hue, more is darker. The text keeps its own colour.
  const shade = Math.round((rate.value ?? 0) * 40);
  return (
    <TableCell
      className="text-right tabular-nums"
      style={{
        backgroundColor: `color-mix(in oklab, var(--series-1) ${shade}%, transparent)`,
      }}
    >
      <Link
        href={withQuery('/responses', { brandId, engineId })}
        className="font-medium underline decoration-foreground/30 hover:decoration-foreground"
      >
        {percent(rate.value)}
      </Link>
      {/* Darker than the usual muted text, which is too faint on a shaded cell. */}
      <span className="block text-xs text-foreground/75">
        {rate.count} of {rate.n}
      </span>
    </TableCell>
  );
}

export default async function OverviewPage() {
  const project = await getProject();
  const [visibility, volatility, prompts] = await Promise.all([
    getVisibility(project.id),
    getVolatility(project.id),
    getPrompts(project.id),
  ]);

  const finding = headline(visibility, volatility);
  const parsedAnswers = visibility.days.reduce(
    (sum, entry) => sum + entry.answers,
    0,
  );
  const answering = visibility.engines.filter((engine) =>
    visibility.brands.some(
      (brand) =>
        (brand.byEngine.find((entry) => entry.engineId === engine.id)
          ?.mentionRate.n ?? 0) > 0,
    ),
  );
  const range = dayRange(visibility.range);

  // The chart draws the brands named most often. Every brand is in the table.
  const charted = visibility.brands
    .filter((brand) => brand.overall.mentionRate.count > 0)
    .slice(0, MAX_SERIES);
  const points: ChartPoint[] = visibility.days.map((entry, index) => {
    const point: ChartPoint = { label: day(entry.day).slice(0, -5) };
    for (const brand of charted) {
      const value = brand.byDay[index]?.mentionRate.value ?? null;
      point[String(brand.brandId)] =
        value === null ? null : Math.round(value * 100);
    }
    return point;
  });
  const fullestDay = Math.max(0, ...visibility.days.map((d) => d.answers));
  const disagreement = new Map(
    volatility.byPrompt.map((entry) => [entry.promptId, entry]),
  );

  return (
    <>
      <PageTitle title={project.name}>
        {plural(prompts.items.length, 'buyer question')}, asked to{' '}
        {plural(visibility.engines.length, 'AI engine')} every 6 hours. Every
        answer is stored and searched for {visibility.brands.length} tracked
        brands.
      </PageTitle>

      <section aria-labelledby="finding" className="mb-8">
        <h2 id="finding" className="sr-only">
          The finding
        </h2>
        <Card>
          <CardContent className="space-y-2">
            {finding ? (
              <>
                <p className="max-w-4xl text-xl font-medium text-balance sm:text-2xl">
                  {finding.sentence}
                </p>
                <p className="text-sm text-muted-foreground">
                  Measured on {finding.sample}
                  {range ? `, ${range}` : ''}.
                </p>
              </>
            ) : (
              <p className="text-muted-foreground">
                No answers have been parsed yet.
              </p>
            )}
          </CardContent>
        </Card>
      </section>

      <section aria-label="In numbers" className="mb-8">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatTile
            label="Answers analysed"
            value={
              <Link href="/responses?status=ok" className="hover:underline">
                {count(parsedAnswers)}
              </Link>
            }
            sample={range ?? 'no days yet'}
          />
          <StatTile
            label="Engines answering"
            value={`${answering.length} of ${visibility.engines.length}`}
            sample={
              answering.map((engine) => ENGINE_NAMES[engine.id]).join(', ') ||
              'none yet'
            }
          />
          <StatTile
            label="Tracked brands"
            value={visibility.brands.length}
            sample={`${visibility.brands.filter((b) => b.overall.mentionRate.count > 0).length} named at least once`}
          />
          <StatTile
            label="Questions"
            value={prompts.items.length}
            sample={`${prompts.items.filter((p) => p.active).length} asked in each run`}
          />
        </div>
      </section>

      <section aria-labelledby="by-engine" className="mb-8">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 id="by-engine">Mention rate by brand and engine</h2>
            </CardTitle>
            <CardDescription>
              The share of an engine&apos;s answers that name the brand, with
              the counts under it. A percentage opens the answers behind it.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Brand</TableHead>
                  <TableHead scope="col" className="text-right">
                    All engines
                  </TableHead>
                  {visibility.engines.map((engine) => (
                    <TableHead
                      key={engine.id}
                      scope="col"
                      className="text-right"
                      title={`${engine.label} (${engine.model})`}
                    >
                      {ENGINE_NAMES[engine.id]}
                    </TableHead>
                  ))}
                  <TableHead scope="col" className="text-right">
                    Named first
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibility.brands.map((brand) => (
                  <TableRow key={brand.brandId}>
                    <TableHead scope="row" className="font-medium">
                      {brand.name}
                    </TableHead>
                    <RateCell
                      rate={brand.overall.mentionRate}
                      brandId={brand.brandId}
                    />
                    {brand.byEngine.map((entry) => (
                      <RateCell
                        key={entry.engineId}
                        rate={entry.mentionRate}
                        brandId={brand.brandId}
                        engineId={entry.engineId}
                      />
                    ))}
                    <TableCell className="text-right tabular-nums">
                      {percent(brand.overall.firstPlaceShare.value)}
                      <span className="block text-xs text-muted-foreground">
                        {brand.overall.firstPlaceShare.count} of{' '}
                        {brand.overall.firstPlaceShare.n}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="mt-3 text-xs text-muted-foreground">
              &ldquo;Named first&rdquo; is counted over the answers that name at
              least one tracked brand. A dash means the engine has no analysed
              answers.
            </p>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="by-day" className="mb-8">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 id="by-day">Mention rate per day</h2>
            </CardTitle>
            <CardDescription>
              All engines together, for the {charted.length} brands named most
              often. Days are UTC.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {charted.length > 0 && points.length > 0 ? (
              <MentionRateChart
                series={charted.map((brand) => ({
                  key: String(brand.brandId),
                  name: brand.name,
                }))}
                points={points}
              />
            ) : (
              <p className="text-muted-foreground">Nothing to draw yet.</p>
            )}
            <details>
              <summary className="cursor-pointer text-sm underline">
                The same numbers as a table
              </summary>
              <Table className="mt-2">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Day</TableHead>
                    <TableHead scope="col" className="text-right">
                      Answers
                    </TableHead>
                    {charted.map((brand) => (
                      <TableHead
                        key={brand.brandId}
                        scope="col"
                        className="text-right"
                      >
                        {brand.name}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibility.days.map((entry, index) => (
                    <TableRow key={entry.day}>
                      <TableHead scope="row">{day(entry.day)}</TableHead>
                      <TableCell className="text-right tabular-nums">
                        <Link
                          href={withQuery('/responses', {
                            from: entry.day,
                            to: entry.day,
                            status: 'ok',
                          })}
                          className="underline"
                        >
                          {count(entry.answers)}
                        </Link>
                        {entry.answers < fullestDay * THIN_DAY_SHARE ? (
                          <span className="block text-xs text-muted-foreground">
                            few answers
                          </span>
                        ) : null}
                      </TableCell>
                      {charted.map((brand) => {
                        const rate = brand.byDay[index]?.mentionRate;
                        return (
                          <TableCell
                            key={brand.brandId}
                            className="text-right tabular-nums"
                          >
                            {rate ? percent(rate.value) : '–'}
                            {rate ? (
                              <span className="block text-xs text-muted-foreground">
                                {rate.count} of {rate.n}
                              </span>
                            ) : null}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </details>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="questions">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 id="questions">The questions</h2>
            </CardTitle>
            <CardDescription>
              Each one opens a grid of the brand every engine named first, run
              by run.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="divide-y">
              {prompts.items.map((prompt) => {
                const stats = disagreement.get(prompt.id);
                return (
                  <li
                    key={prompt.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
                  >
                    <Link
                      href={`/prompts/${prompt.id}`}
                      className="underline decoration-foreground/30 hover:decoration-foreground"
                    >
                      {prompt.text}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {stats
                        ? `first brand differed within a day in ${stats.disagreementRate.count} of ${plural(stats.disagreementRate.n, 'case')}`
                        : null}
                      {prompt.active ? null : ' no longer asked'}
                    </span>
                  </li>
                );
              })}
            </ol>
          </CardContent>
        </Card>
      </section>
    </>
  );
}
