import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { FirstBrand } from '@/components/first-brand';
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
import { getResponse } from '@/lib/api';
import { count, dateTime, plural, seconds, usd } from '@/lib/format';
import { highlight } from '@/lib/highlight';
import { toId } from '@/lib/params';

export const metadata: Metadata = { title: 'One answer' };

const OUTCOME_NAMES = {
  ok: 'Answered',
  retryable_error: 'Failed, tried again',
  permanent_error: 'Failed for good',
  timeout: 'Timed out',
} as const;

/** Only http and https links are made clickable. */
function safeUrl(url: string): string | null {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export default async function ResponsePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = toId((await params).id);
  if (id === undefined) notFound();
  const answer = await getResponse(id);
  if (!answer) notFound();

  const segments = answer.answerText
    ? highlight(answer.answerText, answer.mentions)
    : [];
  const brandNames = new Map(
    answer.mentions.map((mention) => [mention.brandId, mention.name]),
  );
  const tokens =
    answer.inputTokens === null && answer.outputTokens === null
      ? null
      : `${count(answer.inputTokens ?? 0)} in, ${count(answer.outputTokens ?? 0)} out`;

  return (
    <>
      <PageTitle title={<>&ldquo;{answer.prompt.text}&rdquo;</>}>
        {answer.engine.label} ({answer.model ?? answer.engine.model}), run of{' '}
        {dateTime(answer.slot)}, sample {answer.sampleNo}.{' '}
        <Link href={`/prompts/${answer.prompt.id}`} className="underline">
          Every answer to this question
        </Link>
      </PageTitle>

      <section aria-label="The call" className="mb-8">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatTile
            label="First brand named"
            value={<FirstBrand answer={answer} />}
            sample={`${plural(answer.mentions.length, 'tracked brand')} named`}
          />
          <StatTile
            label="Time taken"
            value={seconds(answer.latencyMs)}
            sample={plural(answer.callAttempts.length, 'attempt')}
          />
          <StatTile
            label="Tokens"
            value={
              tokens === null
                ? '–'
                : count((answer.inputTokens ?? 0) + (answer.outputTokens ?? 0))
            }
            sample={tokens ?? 'not reported'}
          />
          <StatTile
            label="Estimated cost"
            value={usd(answer.costUsd)}
            sample={
              answer.searchCalls === null
                ? 'from a price table'
                : `${plural(answer.searchCalls, 'web search', 'web searches')}; from a price table`
            }
          />
        </div>
      </section>

      <section aria-labelledby="answer" className="mb-8">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 id="answer">The answer</h2>
            </CardTitle>
            <CardDescription>
              As the provider returned it. Tracked brands are marked.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {answer.answerText ? (
              <div className="max-w-3xl text-[0.9375rem] leading-relaxed break-words whitespace-pre-wrap">
                {segments.map((segment, index) =>
                  segment.brandId === undefined ? (
                    segment.text
                  ) : (
                    <mark
                      key={index}
                      className="rounded-sm bg-mark px-0.5 font-medium text-foreground"
                      title={brandNames.get(segment.brandId)}
                    >
                      {segment.text}
                    </mark>
                  ),
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">
                {answer.status === 'failed'
                  ? `The call failed${answer.errorCode ? ` (${answer.errorCode})` : ''}, so there is no answer.`
                  : 'There is no answer yet.'}
              </p>
            )}
          </CardContent>
        </Card>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="brands">
          <Card className="h-full">
            <CardHeader>
              <CardTitle>
                <h2 id="brands">Tracked brands named</h2>
              </CardTitle>
              <CardDescription>
                In the order they first appear
                {answer.parserVersion
                  ? `. Parser version ${answer.parserVersion}.`
                  : '.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {answer.mentions.length === 0 ? (
                <p className="text-muted-foreground">
                  {answer.parseStatus === 'parsed'
                    ? 'This answer names no tracked brand.'
                    : 'This answer has not been analysed.'}
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Position</TableHead>
                      <TableHead scope="col">Brand</TableHead>
                      <TableHead scope="col" className="text-right">
                        Times named
                      </TableHead>
                      <TableHead scope="col">Own site cited</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {answer.mentions.map((mention) => (
                      <TableRow key={mention.brandId}>
                        <TableCell className="tabular-nums">
                          {mention.position}
                        </TableCell>
                        <TableHead scope="row">{mention.name}</TableHead>
                        <TableCell className="text-right tabular-nums">
                          {mention.occurrences}
                        </TableCell>
                        <TableCell>{mention.cited ? 'Yes' : 'No'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="attempts">
          <Card className="h-full">
            <CardHeader>
              <CardTitle>
                <h2 id="attempts">Attempts</h2>
              </CardTitle>
              <CardDescription>
                Every try at calling the engine. More than one means the call
                was retried.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Attempt</TableHead>
                    <TableHead scope="col">Outcome</TableHead>
                    <TableHead scope="col">HTTP status</TableHead>
                    <TableHead scope="col" className="text-right">
                      Time taken
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {answer.callAttempts.map((attempt) => (
                    <TableRow key={attempt.attemptNo}>
                      <TableCell className="tabular-nums">
                        {attempt.attemptNo}
                      </TableCell>
                      <TableCell>
                        {OUTCOME_NAMES[attempt.outcome]}
                        {attempt.errorCode ? (
                          <span className="block text-xs text-muted-foreground">
                            {attempt.errorCode}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {attempt.httpStatus ?? '–'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {seconds(attempt.latencyMs)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </section>
      </div>

      <section aria-labelledby="sources" className="mt-8">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 id="sources">Cited sources</h2>
            </CardTitle>
            <CardDescription>
              {plural(answer.citations.length, 'source')} the engine listed for
              this answer.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {answer.citations.length === 0 ? (
              <p className="text-muted-foreground">None.</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {answer.citations.map((citation) => {
                  const href = safeUrl(citation.url);
                  const text = citation.title || citation.url;
                  return (
                    <li
                      key={citation.position}
                      className="grid grid-cols-[2rem_1fr] gap-x-2"
                    >
                      <span className="text-muted-foreground tabular-nums">
                        {citation.position}.
                      </span>
                      <span className="min-w-0 break-words">
                        {href ? (
                          <a
                            href={href}
                            rel="noopener noreferrer nofollow"
                            className="underline decoration-foreground/30 hover:decoration-foreground"
                          >
                            {text}
                          </a>
                        ) : (
                          text
                        )}
                        <span className="block text-xs text-muted-foreground">
                          {citation.domain}
                          {citation.brandId !== null
                            ? ' · a tracked brand’s own site'
                            : ''}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </CardContent>
        </Card>
      </section>
    </>
  );
}
