import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AnswerText } from '@/components/answers/answer-text';
import { CallFacts, TriesTable } from '@/components/answers/call-facts';
import { MentionCard } from '@/components/answers/mention-card';
import { OtherProducts } from '@/components/answers/other-products';
import { SourcesTable } from '@/components/answers/sources-table';
import { StatusBadge } from '@/components/badge';
import { EngineName } from '@/components/engine-name';
import { PageShell } from '@/components/page-shell';
import { PageTitle } from '@/components/page-title';
import { Section, Subheading } from '@/components/section';
import { Fact } from '@/components/stat-tile';
import { getBrands, getProject, getResponse, withQuery } from '@/lib/api';
import { analysisLine, callFacts, markFirst } from '@/lib/answers';
import { NONE, count, dateTime, plural } from '@/lib/format';
import { highlight } from '@/lib/highlight';
import { toId, toRange } from '@/lib/params';
import { readZone } from '@/lib/zone-server';

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// The same request as the page's: it is made once for both.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = toId((await params).id);
  const answer = id === undefined ? null : await getResponse(id);
  return { title: answer ? `Call ${answer.id}` : 'Page not found' };
}

export default async function ResponsePage({ params, searchParams }: Props) {
  const id = toId((await params).id);
  if (id === undefined) notFound();
  // This page shows one call whatever the date range; its links keep the range.
  const range = toRange(await searchParams);
  const [answer, project, zone] = await Promise.all([
    getResponse(id),
    getProject(),
    readZone(),
  ]);
  if (!answer) notFound();
  const brands = new Map(
    (await getBrands(project.id)).items.map((brand) => [brand.id, brand]),
  );

  const { status, parseStatus, mentions, citations, analysis } = answer;
  const text = status === 'ok' ? answer.answerText : null;
  const chars = count(text?.length ?? 0);
  const parsed = parseStatus === 'parsed';
  const own = citations.filter((citation) => citation.brandId !== null).length;
  const read = analysisLine(analysis, zone);
  // What to say where the parser's results would be, while there are none.
  const unparsed =
    parseStatus === 'failed'
      ? 'The parser stopped with an error on this answer. The answer is stored, and it is not in any rate’s sample.'
      : 'The parser has not read this answer yet. The answer is stored.';

  return (
    <PageShell>
      <PageTitle
        crumb={
          <>
            <Link href={withQuery('/responses', range)}>Answers</Link> / Call{' '}
            {answer.id}
          </>
        }
        title={<>&ldquo;{answer.prompt.text}&rdquo;</>}
        style={{
          fontSize: 'clamp(22px,3.2vw,32px)',
          lineHeight: 1.2,
          letterSpacing: '-0.02em',
          maxWidth: '26em',
          textWrap: 'balance',
        }}
      />
      <p
        style={{
          margin: '12px 0 0',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '6px 14px',
          alignItems: 'center',
          fontSize: 13.5,
        }}
      >
        <EngineName
          id={answer.engineId}
          label={answer.engine.label}
          model={answer.engine.model}
        />
        <span>{dateTime(answer.slot, zone)}</span>
        <StatusBadge status={status} />
        <Link href={withQuery(`/prompts/${answer.prompt.id}`, range)}>
          All runs of this prompt
        </Link>
      </p>

      {status === 'failed' ? (
        <Section
          title="The call failed. There is no answer text."
          description="Every try returned an error, so nothing was stored to parse or read. Failed calls count as calls, not as answers."
        >
          <dl style={{ margin: 0, maxWidth: '80ch', display: 'grid', gap: 10 }}>
            {answer.errorCode ? (
              <Fact
                label="Error code"
                style={{
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--destructive)',
                  fontWeight: 600,
                }}
              >
                {answer.errorCode}
              </Fact>
            ) : (
              <Fact label="Error code" why="none was stored">
                {NONE}
              </Fact>
            )}
            {answer.errorMessage ? (
              <Fact
                label="Message from the provider"
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12.5,
                  overflowWrap: 'anywhere',
                }}
              >
                {answer.errorMessage}
              </Fact>
            ) : (
              <Fact label="Message from the provider" why="none was stored">
                {NONE}
              </Fact>
            )}
          </dl>
        </Section>
      ) : null}

      {status === 'pending' || status === 'running' ? (
        <Section
          title="The call has not finished. There is no answer text yet."
          description="The run is scheduled or in progress. The answer appears here once the engine has returned it."
        />
      ) : null}

      {status === 'ok' ? (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns:
                'repeat(auto-fit,minmax(min(100%,440px),1fr))',
              gap: '0 16px',
              alignItems: 'start',
            }}
          >
            <Section
              title="The answer, as returned"
              description={
                text === null
                  ? `${NONE} No text. The call succeeded, but no answer text is stored.`
                  : `Exactly the provider’s text, ${chars} characters, with its markdown marks left visible and nothing rendered. Tracked brands are marked; the small number is the order of first appearance.`
              }
            >
              {text === null ? null : (
                <AnswerText
                  segments={markFirst(highlight(text, mentions), mentions)}
                />
              )}
            </Section>

            <Section
              title="Tracked brands, in order"
              description={
                mentions.length > 0
                  ? `${plural(mentions.length, 'tracked brand')}, by first appearance. Counted by the parser: position, the line of the first mention, and whether the answer cites the brand’s own site. Under each, what the model read.`
                  : parsed
                    ? `This answer names no tracked brand. The parser read all ${chars} characters and found none of the tracked names or their aliases. That is a result, not an error: the answer counts in every rate’s sample.`
                    : unparsed
              }
            >
              {mentions.map((mention) => (
                <MentionCard
                  key={mention.brandId}
                  mention={mention}
                  brand={brands.get(mention.brandId)}
                  analysis={analysis}
                  range={range}
                />
              ))}
              {read ? (
                <p className="cap" style={{ margin: '12px 0 0' }}>
                  {read}
                </p>
              ) : null}

              <Subheading>Other products the model listed</Subheading>
              <OtherProducts
                products={answer.otherProducts}
                analysis={analysis}
                range={range}
              />
            </Section>
          </div>

          <Section
            title="Sources cited"
            description={
              citations.length > 0
                ? `${plural(citations.length, 'source')} in the order the answer lists them; ${own} of ${citations.length} on a tracked brand’s own site.`
                : parsed
                  ? `${NONE} No sources. This answer links to nothing, so it counts among the answers without sources.`
                  : unparsed
            }
          >
            {citations.length > 0 ? (
              <SourcesTable
                citations={citations}
                brands={brands}
                range={range}
              />
            ) : null}
          </Section>
        </>
      ) : null}

      <Section title="The call">
        <CallFacts facts={callFacts(answer, zone)} />
        <Subheading>Tries</Subheading>
        {answer.callAttempts.length > 0 ? (
          <TriesTable attempts={answer.callAttempts} zone={zone} />
        ) : (
          <p className="cap" style={{ margin: 0 }}>
            {NONE} No try has been recorded for this call.
          </p>
        )}
      </Section>
    </PageShell>
  );
}
