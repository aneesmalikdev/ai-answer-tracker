import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BrandName } from '@/components/brand-name';
import { MeanCell, RateCell } from '@/components/cells';
import { EmptyState } from '@/components/empty-state';
import { ThinNotice } from '@/components/notice';
import { PageShell } from '@/components/page-shell';
import { PageTitle } from '@/components/page-title';
import {
  EmptyCellKey,
  FirstBrandGrid,
  FirstBrandKeys,
} from '@/components/prompts/first-brand-grid';
import { Section, Subheading } from '@/components/section';
import { FigureTile } from '@/components/stat-tile';
import {
  getBrands,
  getProject,
  getPromptMatrix,
  getPrompts,
  getResponses,
  getVolatility,
  withQuery,
} from '@/lib/api';
import { THIN, count, day, mean, plural, rate } from '@/lib/format';
import { toDay, toId, toRange } from '@/lib/params';
import { readZone } from '@/lib/zone-server';
import {
  TINTS,
  firstBrands,
  gridDays,
  gridPage,
  promptNumbers,
  shownRuns,
} from '@/lib/prompts';
import { addDays } from '@/lib/range';

export const metadata: Metadata = { title: 'One prompt' };

/** The most calls one request for the grid returns. */
const GRID_CALLS = 500;

export default async function PromptPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const promptId = toId((await params).id);
  if (promptId === undefined) notFound();
  const query = await searchParams;
  const range = toRange(query);
  // The grid shows the runs before this day: the "older runs" link sets it.
  const before = toDay(query.before);

  const project = await getProject();
  const zone = await readZone();
  const prompts = await getPrompts(project.id);
  const prompt = prompts.items.find((item) => item.id === promptId);
  if (!prompt) notFound();

  const lastGridDay = before ? addDays(before, -1) : undefined;
  const gridTo =
    lastGridDay && range.to
      ? lastGridDay < range.to
        ? lastGridDay
        : range.to
      : (lastGridDay ?? range.to);
  const calls = { projectId: project.id, promptId, ...range };
  const [matrix, volatility, brandList, list, ok, failed] = await Promise.all([
    getPromptMatrix(project.id, range),
    getVolatility(project.id, range),
    getBrands(project.id),
    getResponses({ ...calls, to: gridTo, limit: GRID_CALLS }),
    getResponses({ ...calls, status: 'ok', limit: 1 }),
    getResponses({ ...calls, status: 'failed', limit: 1 }),
  ]);
  const brands = new Map(brandList.items.map((brand) => [brand.id, brand]));
  const number = promptNumbers(prompts.items).get(promptId) ?? promptId;
  const row = matrix.prompts.find((item) => item.promptId === promptId);
  const groups = volatility.byPrompt.find((item) => item.promptId === promptId);
  const answers = row?.answers ?? 0;
  const thin = answers > 0 && answers < THIN;

  const order = firstBrands(row?.cells ?? []);
  const namedFirst = order.reduce((sum, item) => sum + item.times, 0);
  const grid = gridPage(gridDays(list.items, zone), list.nextCursor !== null);
  const showSample = list.items.some((item) => item.sampleNo > 1);

  const withGroups = <T extends { sample: string; className: string }>(
    view: T,
  ): T =>
    view.className === 'nd'
      ? view
      : { ...view, sample: `${view.sample} groups` };
  const answersHref = withQuery('/responses', { ...range, promptId });
  const cells = [...(row?.cells ?? [])].sort(
    (a, b) => (b.mentionRate.value ?? -1) - (a.mentionRate.value ?? -1),
  );

  return (
    <PageShell range={matrix.range} computedAt={matrix.generatedAt} zone={zone}>
      <PageTitle
        crumb={
          <>
            <Link href={withQuery('/prompts', range)}>Prompts</Link> / Prompt{' '}
            {number}
          </>
        }
        title={<>&ldquo;{prompt.text}&rdquo;</>}
        style={{
          fontSize: 'clamp(24px,3.6vw,36px)',
          lineHeight: 1.2,
          letterSpacing: '-0.022em',
          maxWidth: '24em',
          textWrap: 'balance',
        }}
      />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(165px,1fr))',
          gap: 10,
          marginTop: 24,
        }}
      >
        <FigureTile
          label="Calls"
          value={count(ok.total + failed.total)}
          sample={`${count(failed.total)} failed`}
          href={
            failed.total > 0
              ? withQuery('/responses', {
                  ...range,
                  promptId,
                  status: 'failed',
                })
              : undefined
          }
        />
        <FigureTile
          label="Answers"
          view={{
            value: count(answers),
            sample: answers > 0 ? 'open the answers' : 'no parsed answer',
            className: thin ? 'thin' : '',
          }}
          href={answers > 0 ? answersHref : undefined}
        />
        <FigureTile
          label="Tracked brands per answer"
          view={mean(row?.brandsPerAnswer, { why: 'no answers' })}
        />
        <FigureTile
          label="Disagreement rate"
          view={withGroups(
            rate(groups?.disagreementRate, { why: 'no repeated question yet' }),
          )}
          note="same engine, same day, different first brand"
        />
        <FigureTile
          label="Set similarity"
          view={withGroups(
            mean(groups?.setSimilarity, {
              digits: 2,
              why: 'no repeated question yet',
            }),
          )}
          note="0 to 1; 1 = always the same brands"
        />
      </div>

      <Section
        title="The first brand named, run by run"
        description={
          <>
            The same question, asked every 6 hours to each engine. Each cell is
            the first tracked brand that answer named, and opens the answer.{' '}
            {order.length === 0
              ? answers > 0
                ? `None of its ${plural(answers, 'answer')} names a tracked brand.`
                : 'It has no parsed answer in this date range yet.'
              : `${plural(order.length, 'different brand')} ${order.length === 1 ? 'was' : 'were'} named first in ${
                  namedFirst === answers
                    ? plural(answers, 'answer')
                    : `${count(namedFirst)} of ${plural(answers, 'answer')}; the others name no tracked brand`
                }:`}
          </>
        }
      >
        {order.length > 0 ? (
          <FirstBrandKeys order={order} brands={brands} />
        ) : null}
        {grid.shown.length === 0 ? (
          <EmptyState
            title={
              before
                ? `No runs before ${day(before)}.`
                : 'No runs in this date range.'
            }
          >
            {before ? (
              <>
                <Link href={withQuery(`/prompts/${promptId}`, range)}>
                  Back to the newest runs
                </Link>
                .
              </>
            ) : (
              'This question was not asked on these days. Choose the whole period in the header to see every run.'
            )}
          </EmptyState>
        ) : (
          <>
            <FirstBrandGrid
              engines={list.engines}
              days={grid.shown}
              order={order}
              brands={brands}
              showSample={showSample}
              zone={zone}
            />
            <p className="cap" style={{ margin: '12px 0 0' }}>
              The tint and the small mark before a name identify a brand inside
              this grid only; they mean nothing elsewhere on the site.
              {order.length > TINTS
                ? ` Only the ${TINTS} brands named first most often have them.`
                : ''}{' '}
              {shownRuns({
                days: grid.shown.length,
                before,
                older: grid.olderThan !== null,
                ranged: Boolean(range.from || range.to),
              })}{' '}
              {grid.olderThan ? (
                <Link
                  href={withQuery(`/prompts/${promptId}`, {
                    ...range,
                    before: grid.olderThan,
                  })}
                >
                  Older runs →
                </Link>
              ) : null}
              {before ? (
                <>
                  {grid.olderThan ? ' · ' : null}
                  <Link href={withQuery(`/prompts/${promptId}`, range)}>
                    Newest runs
                  </Link>
                </>
              ) : null}
            </p>
            <Subheading>When a cell has no brand</Subheading>
            <EmptyCellKey />
          </>
        )}
      </Section>

      <Section
        title="The brands in its answers"
        description="For each tracked brand: how many of this prompt’s answers name it, where, and how often first."
      >
        {!row ? (
          <EmptyState title="No answers in this date range.">
            A brand&rsquo;s numbers need at least one parsed answer to this
            prompt.
          </EmptyState>
        ) : (
          <>
            {thin ? (
              <ThinNotice>
                Every value rests on {plural(answers, 'answer')} or fewer: thin
                throughout.
              </ThinNotice>
            ) : null}
            <div className="tw">
              <table className="t" style={{ maxWidth: 760 }}>
                <thead>
                  <tr>
                    <th scope="col" className="l pin">
                      Brand
                    </th>
                    <th scope="col">
                      Mention rate
                      <small>of {plural(answers, 'answer')}</small>
                    </th>
                    <th scope="col">
                      Average position<small>over its mentions</small>
                    </th>
                    <th scope="col">Times named first</th>
                  </tr>
                </thead>
                <tbody>
                  {cells.map((cell) => {
                    const brand = brands.get(cell.brandId);
                    return (
                      <tr key={cell.brandId}>
                        <td className="l pin">
                          <BrandName
                            id={cell.brandId}
                            name={brand?.name ?? `Brand ${cell.brandId}`}
                            domain={brand?.domain}
                            href={withQuery(`/brands/${cell.brandId}`, range)}
                          />
                        </td>
                        <RateCell
                          rate={cell.mentionRate}
                          sample=""
                          quiet={thin}
                          bar="under"
                        >
                          <Link
                            className="n"
                            href={withQuery('/responses', {
                              ...range,
                              promptId,
                              brandId: cell.brandId,
                            })}
                          >
                            {plural(cell.mentionRate.count, 'answer')}
                          </Link>
                        </RateCell>
                        {/* Its sample is the count beside it, unless the
                            notice is absent and the mark has to show. */}
                        <MeanCell
                          mean={cell.averagePosition}
                          sample={
                            thin || cell.averagePosition.n >= THIN
                              ? ''
                              : undefined
                          }
                          why="no mentions"
                          quiet={thin}
                        />
                        <td>{count(cell.firstPlace)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Section>
    </PageShell>
  );
}
