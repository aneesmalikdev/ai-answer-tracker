import { ENGINE_IDS } from '@tracker/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import { CallsTable } from '@/components/answers/calls-table';
import { ActiveFilters, FilterForm } from '@/components/answers/filter-form';
import { EmptyState } from '@/components/empty-state';
import { PageShell } from '@/components/page-shell';
import { PageTitle } from '@/components/page-title';
import {
  getBrands,
  getPipeline,
  getProject,
  getPrompts,
  getResponses,
  withQuery,
} from '@/lib/api';
import {
  activeFilters,
  dayOfRange,
  daysBetween,
  narrowToDay,
  toFilters,
} from '@/lib/answers';
import { ENGINE_NAMES } from '@/lib/engines';
import { count, dayRange } from '@/lib/format';
import { toId, toRange } from '@/lib/params';
import { failedCalls } from '@/lib/pipeline';
import { readZone } from '@/lib/zone-server';

export const metadata: Metadata = { title: 'Answers' };

const PAGE_SIZE = 50;

export default async function ResponsesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const asked = toFilters(query);
  // A range of one day, as a day link on another page writes it, is the day
  // filter here.
  const { range, day: oneDay } = dayOfRange(toRange(query), asked.day);
  const filters = { ...asked, day: oneDay };
  const cursor = toId(query.cursor);
  const filtered = Object.values(filters).some((value) => value !== undefined);

  const project = await getProject();
  const [list, unfiltered, pipeline, prompts, brands, zone] = await Promise.all(
    [
      getResponses({
        projectId: project.id,
        ...filters,
        // The API takes a day as `from` and `to`.
        day: undefined,
        ...narrowToDay(range, oneDay),
        cursor,
        limit: PAGE_SIZE,
      }),
      // Every call of the range, for the count in the first line.
      filtered
        ? getResponses({ projectId: project.id, ...range, limit: 1 })
        : null,
      getPipeline(project.id, range),
      getPrompts(project.id),
      getBrands(project.id),
      readZone(),
    ],
  );

  const total = unfiltered ? unfiltered.total : list.total;
  // An answer is a call that succeeded and that the parser has read.
  const answers = pipeline.parseDelayMs.n;
  const failed = failedCalls(pipeline.overall);
  const active = activeFilters(filters, {
    engines: ENGINE_NAMES,
    prompts: new Map(prompts.items.map((prompt) => [prompt.id, prompt.text])),
    brands: new Map(brands.items.map((brand) => [brand.id, brand.name])),
  });
  const days = daysBetween(pipeline.range.firstDay, pipeline.range.lastDay);
  if (oneDay && !days.includes(oneDay)) days.push(oneDay);
  const period = dayRange(pipeline.range) ?? 'this date range';
  const ranged = range.from !== undefined || range.to !== undefined;

  return (
    <PageShell
      range={pipeline.range}
      computedAt={pipeline.generatedAt}
      zone={zone}
    >
      <PageTitle title="Answers">
        The raw material. {count(total)} {total === 1 ? 'call' : 'calls'} to the
        engines, of which {count(answers)}{' '}
        {answers === 1 ? 'is an answer' : 'are answers'} and {count(failed)}{' '}
        failed. Every call is kept, newest first.
      </PageTitle>

      <FilterForm
        filters={filters}
        range={range}
        engines={[...ENGINE_IDS]}
        prompts={prompts.items}
        brands={[...brands.items].sort((a, b) => a.name.localeCompare(b.name))}
        days={days.sort()}
      />
      <ActiveFilters
        active={active}
        filters={filters}
        range={range}
        total={list.total}
      />
      {cursor ? (
        <p style={{ margin: '0 0 12px', fontSize: 13 }}>
          Calls before call {count(cursor)}.{' '}
          <Link href={withQuery('/responses', { ...range, ...filters })}>
            ← Newest calls
          </Link>
        </p>
      ) : null}

      {list.items.length > 0 ? (
        <>
          <CallsTable
            calls={list.items}
            domains={
              new Map(brands.items.map((brand) => [brand.id, brand.domain]))
            }
            range={range}
            zone={zone}
          />
          <p style={{ margin: '16px 0 0' }}>
            {list.nextCursor ? (
              <Link
                href={withQuery('/responses', {
                  ...range,
                  ...filters,
                  cursor: list.nextCursor,
                })}
              >
                Older calls →
              </Link>
            ) : (
              <span className="cap">These are the oldest calls.</span>
            )}{' '}
            <span className="cap" style={{ marginLeft: 8 }}>
              {PAGE_SIZE} rows per page; no page numbers.
            </span>
          </p>
        </>
      ) : filtered ? (
        <EmptyState title="No calls match these filters.">
          Nothing is wrong: there is no call with this combination in {period}.{' '}
          <Link href={withQuery('/responses', range)}>Clear the filters</Link>{' '}
          to see all {count(total)} {total === 1 ? 'call' : 'calls'}.
        </EmptyState>
      ) : (
        <EmptyState title="No calls in this date range.">
          {ranged ? (
            <>
              The range you chose holds no call to an engine.{' '}
              <Link href="/responses">Show the whole period</Link>.
            </>
          ) : (
            'No call to an engine has been stored yet.'
          )}
        </EmptyState>
      )}
    </PageShell>
  );
}
