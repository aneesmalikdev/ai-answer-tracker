import type { Metadata } from 'next';
import Link from 'next/link';
import { EmptyState } from '@/components/empty-state';
import { PageShell } from '@/components/page-shell';
import { PageTitle } from '@/components/page-title';
import { EngineTable } from '@/components/pipeline/engine-table';
import { ModelStage } from '@/components/pipeline/model-stage';
import { Section } from '@/components/section';
import { FigureTile } from '@/components/stat-tile';
import { getPerception, getPipeline, getProject, withQuery } from '@/lib/api';
import { count, mean, rate, usd } from '@/lib/format';
import { toRange } from '@/lib/params';
import { failedCalls, percentiles, sampleOf } from '@/lib/pipeline';
import { readZone } from '@/lib/zone-server';

export const metadata: Metadata = { title: 'Pipeline' };

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const range = toRange(await searchParams);
  const project = await getProject();
  const zone = await readZone();
  const [pipeline, perception] = await Promise.all([
    getPipeline(project.id, range),
    getPerception(project.id, range),
  ]);
  const { overall } = pipeline;
  const failed = failedCalls(overall);
  const tries = mean(overall.attemptsPerCall, { digits: 2 });
  const latency = percentiles(overall.latencyMs, 'no successful call');
  const calls = sampleOf(latency, 'successful calls');
  const cost = mean(overall.costPer1000CallsUsd, {
    format: usd,
    why: 'no call with a cost',
  });
  const wait = percentiles(pipeline.parseDelayMs, 'no parsed answer');
  const waited = sampleOf(wait, 'answers');

  return (
    <PageShell
      range={pipeline.range}
      computedAt={pipeline.generatedAt}
      zone={zone}
    >
      <PageTitle title="Pipeline">
        Does the machinery work? Every call to an engine, its retries and
        failures, and the two steps that read the answers. One total for the
        period.
      </PageTitle>

      {overall.calls === 0 ? (
        <EmptyState title="No calls in this date range.">
          {range.from || range.to ? (
            <>
              The range you chose holds no finished call to an engine, so there
              is nothing to measure.{' '}
              <Link href="/pipeline">Show the whole period</Link>.
            </>
          ) : (
            'No call to an engine has finished yet, so there is nothing to measure.'
          )}
        </EmptyState>
      ) : (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(165px,1fr))',
              gap: 10,
              marginTop: 8,
            }}
          >
            <FigureTile
              label="Calls"
              value={count(overall.calls)}
              sample="open the list"
              href={withQuery('/responses', range)}
            />
            <FigureTile
              label="Succeeded"
              view={rate(overall.okRate, { why: 'no calls' })}
            >
              {failed > 0 ? (
                <Link
                  className="n"
                  href={withQuery('/responses', { ...range, status: 'failed' })}
                  style={{ color: 'var(--destructive)' }}
                >
                  {count(failed)} failed
                </Link>
              ) : (
                <span className="n">0 failed</span>
              )}
            </FigureTile>
            <FigureTile
              label="Needed a retry"
              view={rate(overall.retryRate, { why: 'no calls' })}
            >
              {tries.className === 'nd' ? null : (
                <span className="n">{tries.value} tries per call</span>
              )}
            </FigureTile>
            <FigureTile
              label="Latency, median"
              view={{ ...latency, value: latency.p50, sample: calls }}
            />
            <FigureTile
              label="Latency, 95th percentile"
              view={{ ...latency, value: latency.p95, sample: calls }}
            />
            <FigureTile
              label="Estimated cost per 1,000 calls"
              view={{
                ...cost,
                sample:
                  cost.className === 'nd'
                    ? cost.sample
                    : `${cost.sample} calls with a cost`,
              }}
              note="from price lists; failed calls are not in it"
            />
          </div>

          <Section
            title="Per engine"
            description="Failures are shown as they are. A failed count opens those calls."
          >
            <EngineTable
              rows={pipeline.byEngine}
              engines={pipeline.engines}
              range={range}
            />
          </Section>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns:
                'repeat(auto-fit,minmax(min(100%,420px),1fr))',
              gap: '0 16px',
            }}
          >
            <Section
              title="The parser’s delay"
              description="How long a stored answer waited until the fixed-rule parser had read it. Two figures, because they can be seconds and hours apart."
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 10,
                }}
              >
                <FigureTile
                  label="Median"
                  view={{ ...wait, value: wait.p50, sample: waited }}
                />
                <FigureTile
                  label="95th percentile"
                  view={{ ...wait, value: wait.p95, sample: waited }}
                />
              </div>
              <p
                className="cap"
                style={{ margin: '10px 0 0', maxWidth: '60ch' }}
              >
                Expect seconds here. The earliest answers were parsed a second
                time, hours or days later, before the time of the first parse
                was stored separately; they count with the later time and can
                raise the 95th percentile.
              </p>
            </Section>
            <Section
              title="The model stage"
              description="The second language model that reads each parsed answer. These figures are counted about the stage; its readings are marked as readings wherever they appear."
            >
              <ModelStage
                coverage={perception.coverage}
                stage={perception.stage}
              />
            </Section>
          </div>
        </>
      )}
    </PageShell>
  );
}
