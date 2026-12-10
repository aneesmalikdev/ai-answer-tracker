import type { EngineId, ResponseSummary } from '@tracker/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { FirstBrand } from '@/components/first-brand';
import { PageTitle } from '@/components/page-title';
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
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getProject, getPrompts, getResponses } from '@/lib/api';
import { ENGINE_NAMES } from '@/lib/engines';
import { dateTime, plural } from '@/lib/format';
import { toId } from '@/lib/params';

export const metadata: Metadata = { title: 'One question' };

/** The first brand of an analysed answer; 0 stands for "no tracked brand". */
function firstBrandKey(answer: ResponseSummary): number | null {
  if (answer.status !== 'ok' || answer.parseStatus !== 'parsed') return null;
  return answer.firstBrand?.id ?? 0;
}

/** How many different first brands a set of answers names. */
function distinctFirstBrands(answers: ResponseSummary[]): {
  distinct: number;
  analysed: number;
} {
  const keys = answers
    .map(firstBrandKey)
    .filter((key): key is number => key !== null);
  return { distinct: new Set(keys).size, analysed: keys.length };
}

/** "All 4 the same", "3 different in 4", or a dash with nothing to compare. */
function agreement({
  distinct,
  analysed,
}: {
  distinct: number;
  analysed: number;
}): string {
  if (analysed < 2) return '–';
  return distinct === 1
    ? `All ${analysed} the same`
    : `${distinct} different in ${analysed}`;
}

export default async function PromptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const promptId = toId((await params).id);
  if (promptId === undefined) notFound();

  const project = await getProject();
  const [prompts, list] = await Promise.all([
    getPrompts(project.id),
    getResponses({ promptId, limit: 500 }),
  ]);
  const prompt = prompts.items.find((item) => item.id === promptId);
  if (!prompt) notFound();

  // One row per run and sample, newest first; one column per engine.
  const rows = new Map<
    string,
    {
      slot: string;
      sampleNo: number;
      cells: Partial<Record<EngineId, ResponseSummary>>;
    }
  >();
  for (const answer of list.items) {
    const key = `${answer.runId}|${answer.sampleNo}`;
    const row = rows.get(key) ?? {
      slot: answer.slot,
      sampleNo: answer.sampleNo,
      cells: {},
    };
    row.cells[answer.engineId] = answer;
    rows.set(key, row);
  }
  const samplesPerRun = Math.max(1, ...list.items.map((a) => a.sampleNo));

  return (
    <>
      <PageTitle title={<>&ldquo;{prompt.text}&rdquo;</>}>
        The brand each engine named first, every time this question was asked.
        Read across a row to compare the engines, and down a column to see
        whether one engine repeats itself.
      </PageTitle>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>First brand named, by run and engine</h2>
          </CardTitle>
          <CardDescription>
            {plural(list.total, 'call')} in {plural(rows.size, 'row')}
            {list.total > list.items.length
              ? `; the newest ${list.items.length} are shown`
              : ''}
            . A cell opens the full answer.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rows.size === 0 ? (
            <p className="text-muted-foreground">
              This question has not been asked yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Run (UTC)</TableHead>
                  {list.engines.map((engine) => (
                    <TableHead
                      key={engine.id}
                      scope="col"
                      title={`${engine.label} (${engine.model})`}
                    >
                      {ENGINE_NAMES[engine.id]}
                    </TableHead>
                  ))}
                  <TableHead scope="col">Across engines</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...rows.entries()].map(([key, row]) => {
                  const across = distinctFirstBrands(Object.values(row.cells));
                  return (
                    <TableRow key={key}>
                      <TableHead scope="row" className="font-normal">
                        {dateTime(row.slot)}
                        {samplesPerRun > 1 ? `, sample ${row.sampleNo}` : ''}
                      </TableHead>
                      {list.engines.map((engine) => {
                        const answer = row.cells[engine.id];
                        return (
                          <TableCell key={engine.id}>
                            {answer ? (
                              <Link
                                href={`/responses/${answer.id}`}
                                className="underline decoration-foreground/30 hover:decoration-foreground"
                              >
                                <FirstBrand answer={answer} />
                              </Link>
                            ) : (
                              <span className="text-muted-foreground">
                                Not asked
                              </span>
                            )}
                          </TableCell>
                        );
                      })}
                      <TableCell className="text-muted-foreground">
                        {agreement(across)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableHead scope="row">Down the column</TableHead>
                  {list.engines.map((engine) => {
                    const down = distinctFirstBrands(
                      list.items.filter((a) => a.engineId === engine.id),
                    );
                    return (
                      <TableCell
                        key={engine.id}
                        className="font-normal text-muted-foreground"
                      >
                        {agreement(down)}
                      </TableCell>
                    );
                  })}
                  <TableCell />
                </TableRow>
              </TableFooter>
            </Table>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            &ldquo;No tracked brand&rdquo; counts as an answer of its own when
            answers are compared.
          </p>
        </CardContent>
      </Card>

      <p className="mt-6 text-sm">
        <Link href={`/responses?promptId=${prompt.id}`} className="underline">
          All answers to this question
        </Link>
      </p>
    </>
  );
}
