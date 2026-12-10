import { ENGINE_IDS } from '@tracker/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import { FirstBrand } from '@/components/first-brand';
import { PageTitle } from '@/components/page-title';
import { Card, CardContent } from '@/components/ui/card';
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
  getResponses,
  getVisibility,
  withQuery,
} from '@/lib/api';
import { ENGINE_NAMES } from '@/lib/engines';
import { count, dateTime, day, seconds } from '@/lib/format';
import { toDay, toId, toOneOf } from '@/lib/params';

export const metadata: Metadata = { title: 'Answers' };

const STATUSES = ['ok', 'failed'] as const;
const STATUS_NAMES = { ok: 'Answered', failed: 'Call failed' } as const;
const PAGE_SIZE = 50;

const selectClass =
  'h-9 max-w-full rounded-md border bg-card px-2 text-sm text-foreground';

export default async function ResponsesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const filters = {
    engineId: toOneOf(query.engineId, ENGINE_IDS),
    brandId: toId(query.brandId),
    promptId: toId(query.promptId),
    status: toOneOf(query.status, STATUSES),
    from: toDay(query.from),
    to: toDay(query.to),
  };
  const cursor = toId(query.cursor);

  const project = await getProject();
  const [list, visibility, prompts] = await Promise.all([
    getResponses({
      projectId: project.id,
      ...filters,
      cursor,
      limit: PAGE_SIZE,
    }),
    getVisibility(project.id),
    getPrompts(project.id),
  ]);
  const brands = [...visibility.brands].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const prompt = prompts.items.find((item) => item.id === filters.promptId);
  const days =
    filters.from && filters.to && filters.from === filters.to
      ? `on ${day(filters.from)}`
      : [
          filters.from ? `from ${day(filters.from)}` : '',
          filters.to ? `to ${day(filters.to)}` : '',
        ]
          .filter(Boolean)
          .join(' ');
  const filtered = Object.values(filters).some((value) => value !== undefined);

  return (
    <>
      <PageTitle title="Answers">
        Every call the collector made, newest first. These are the rows behind
        each number on the other pages.
      </PageTitle>

      <form
        method="get"
        action="/responses"
        className="mb-4 flex flex-wrap items-end gap-3"
      >
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Engine</span>
          <select
            name="engineId"
            defaultValue={filters.engineId ?? ''}
            className={selectClass}
          >
            <option value="">All engines</option>
            {list.engines.map((engine) => (
              <option key={engine.id} value={engine.id}>
                {ENGINE_NAMES[engine.id]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Mentions the brand</span>
          <select
            name="brandId"
            defaultValue={filters.brandId ?? ''}
            className={selectClass}
          >
            <option value="">Any or none</option>
            {brands.map((brand) => (
              <option key={brand.brandId} value={brand.brandId}>
                {brand.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Outcome</span>
          <select
            name="status"
            defaultValue={filters.status ?? ''}
            className={selectClass}
          >
            <option value="">Any outcome</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_NAMES[status]}
              </option>
            ))}
          </select>
        </label>
        {/* Filters that come from a link on another page stay in force. */}
        {filters.promptId ? (
          <input type="hidden" name="promptId" value={filters.promptId} />
        ) : null}
        {filters.from ? (
          <input type="hidden" name="from" value={filters.from} />
        ) : null}
        {filters.to ? (
          <input type="hidden" name="to" value={filters.to} />
        ) : null}
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          Show
        </button>
        {filtered ? (
          <Link href="/responses" className="py-2 text-sm underline">
            Clear all filters
          </Link>
        ) : null}
      </form>

      <p className="mb-3 text-sm text-muted-foreground" role="status">
        {count(list.total)} {list.total === 1 ? 'call matches' : 'calls match'}
        {prompt ? ` for the question “${prompt.text}”` : ''}
        {days ? ` ${days}` : ''}.{cursor ? ' This is a later page.' : ''}
      </p>

      <Card>
        <CardContent>
          {list.items.length === 0 ? (
            <p className="text-muted-foreground">Nothing matches.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Run (UTC)</TableHead>
                  <TableHead scope="col">Engine</TableHead>
                  <TableHead scope="col">Question</TableHead>
                  <TableHead scope="col">First brand named</TableHead>
                  <TableHead scope="col" className="text-right">
                    Time taken
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.items.map((answer) => (
                  <TableRow key={answer.id}>
                    <TableCell>
                      <Link
                        href={`/responses/${answer.id}`}
                        className="underline decoration-foreground/30 hover:decoration-foreground"
                      >
                        {dateTime(answer.slot)}
                      </Link>
                    </TableCell>
                    <TableCell>{ENGINE_NAMES[answer.engineId]}</TableCell>
                    <TableCell className="max-w-md min-w-56 whitespace-normal">
                      <Link
                        href={`/prompts/${answer.prompt.id}`}
                        className="hover:underline"
                      >
                        {answer.prompt.text}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <FirstBrand answer={answer} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {seconds(answer.latencyMs)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {list.nextCursor ? (
        <p className="mt-4 text-sm">
          <Link
            href={withQuery('/responses', {
              ...filters,
              cursor: list.nextCursor,
            })}
            className="underline"
          >
            Older answers
          </Link>
        </p>
      ) : null}
    </>
  );
}
