import type { PipelineStats } from '@tracker/core';
import type { Metadata } from 'next';
import Link from 'next/link';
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
import { getPipeline, getProject, withQuery } from '@/lib/api';
import { ENGINE_NAMES } from '@/lib/engines';
import {
  count,
  dayRange,
  decimal,
  percent,
  plural,
  seconds,
  usd,
} from '@/lib/format';

export const metadata: Metadata = { title: 'Pipeline' };

/** The cells of one row of the table: an engine, or all of them together. */
function StatCells({ stats }: { stats: PipelineStats }) {
  return (
    <>
      <TableCell className="text-right tabular-nums">
        {count(stats.calls)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {percent(stats.okRate.value)}
        <span className="block text-xs text-muted-foreground">
          {stats.okRate.count} of {stats.okRate.n}
        </span>
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {decimal(stats.attemptsPerCall.value)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {percent(stats.retryRate.value)}
        <span className="block text-xs text-muted-foreground">
          {stats.retryRate.count} of {stats.retryRate.n}
        </span>
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {seconds(stats.latencyMs.p50)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {seconds(stats.latencyMs.p95)}
        <span className="block text-xs text-muted-foreground">
          n = {stats.latencyMs.n}
        </span>
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {usd(stats.costPer1000CallsUsd.value)}
        <span className="block text-xs text-muted-foreground">
          n = {stats.costPer1000CallsUsd.n}
        </span>
      </TableCell>
    </>
  );
}

export default async function PipelinePage() {
  const project = await getProject();
  const pipeline = await getPipeline(project.id);
  const { overall, parseDelayMs } = pipeline;
  const range = dayRange(pipeline.range);

  return (
    <>
      <PageTitle title="Pipeline">
        How the collection behaved: every call to an engine, its retries, how
        long it took, and what it is estimated to have cost.
        {range ? ` ${range}, UTC.` : ''}
      </PageTitle>

      <section aria-label="In numbers" className="mb-8">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatTile
            label="Calls finished"
            value={
              <Link href="/responses" className="hover:underline">
                {count(overall.calls)}
              </Link>
            }
            sample={`${percent(overall.okRate.value)} answered (${overall.okRate.count} of ${overall.okRate.n})`}
          />
          <StatTile
            label="Calls retried"
            value={percent(overall.retryRate.value)}
            sample={`${overall.retryRate.count} of ${plural(overall.retryRate.n, 'call')}`}
          />
          <StatTile
            label="Median time to answer"
            value={seconds(overall.latencyMs.p50)}
            sample={`95th percentile ${seconds(overall.latencyMs.p95)}, n = ${overall.latencyMs.n}`}
          />
          <StatTile
            label="Median wait for the parser"
            value={seconds(parseDelayMs.p50)}
            sample={`95th percentile ${seconds(parseDelayMs.p95)}, n = ${parseDelayMs.n}`}
          />
        </div>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>By engine</h2>
          </CardTitle>
          <CardDescription>
            A call is one question to one engine. An attempt is one try at it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Engine</TableHead>
                <TableHead scope="col" className="text-right">
                  Calls
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Answered
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Attempts per call
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Retried
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Median time
                </TableHead>
                <TableHead scope="col" className="text-right">
                  95th percentile
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Cost of 1,000 calls
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pipeline.byEngine.map((stats) => {
                const engine = pipeline.engines.find(
                  (entry) => entry.id === stats.engineId,
                );
                return (
                  <TableRow key={stats.engineId}>
                    <TableHead scope="row">
                      <Link
                        href={withQuery('/responses', {
                          engineId: stats.engineId,
                        })}
                        className="underline decoration-foreground/30 hover:decoration-foreground"
                      >
                        {ENGINE_NAMES[stats.engineId]}
                      </Link>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {engine?.model}
                      </span>
                    </TableHead>
                    <StatCells stats={stats} />
                  </TableRow>
                );
              })}
              <TableRow>
                <TableHead scope="row">All engines</TableHead>
                <StatCells stats={overall} />
              </TableRow>
            </TableBody>
          </Table>
          <p className="mt-3 text-xs text-muted-foreground">
            Times are of the attempt that succeeded. Costs are estimates from a
            price table, not invoices; n is the number of calls behind a figure.{' '}
            <Link
              href="/responses?status=failed"
              className="underline hover:text-foreground"
            >
              The calls that failed
            </Link>
          </p>
        </CardContent>
      </Card>
    </>
  );
}
