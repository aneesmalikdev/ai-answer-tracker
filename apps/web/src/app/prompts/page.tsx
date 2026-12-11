import type { Metadata } from 'next';
import { EmptyState } from '@/components/empty-state';
import { ThinNotice } from '@/components/notice';
import { PageShell } from '@/components/page-shell';
import { PageTitle } from '@/components/page-title';
import { MostNamedTable } from '@/components/prompts/most-named-table';
import { PromptMatrix } from '@/components/prompts/prompt-matrix';
import { Section } from '@/components/section';
import {
  getBrands,
  getProject,
  getPromptMatrix,
  getPrompts,
  getVolatility,
} from '@/lib/api';
import { count, plural } from '@/lib/format';
import { toRange } from '@/lib/params';
import { readZone } from '@/lib/zone-server';
import {
  amount,
  between,
  enginesDiffer,
  promptNumbers,
  sampleRange,
  thinness,
} from '@/lib/prompts';

export const metadata: Metadata = { title: 'Prompts' };

/** The six steps of a matrix cell, as the key under it names them. */
const STEPS = [
  ['q0', '0, looked for and not named'],
  ['q1', '1 to 20'],
  ['q2', '21 to 40'],
  ['q3', '41 to 60'],
  ['q4', '61 to 80'],
  ['q5', '81 to 100'],
] as const;

export default async function PromptsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const range = toRange(await searchParams);
  const project = await getProject();
  const zone = await readZone();
  const [matrix, volatility, brandList, promptList] = await Promise.all([
    getPromptMatrix(project.id, range),
    getVolatility(project.id, range),
    getBrands(project.id),
    getPrompts(project.id),
  ]);
  const brands = new Map(brandList.items.map((brand) => [brand.id, brand]));
  const numbers = promptNumbers(promptList.items);

  // The samples the page rests on: answers per prompt, groups per prompt, and
  // answers per prompt and engine.
  const answers = sampleRange(matrix.prompts.map((prompt) => prompt.answers));
  const groupSizes = matrix.prompts.map(
    (prompt) =>
      volatility.byPrompt.find((item) => item.promptId === prompt.promptId)
        ?.disagreementRate.n ?? 0,
  );
  const groups = sampleRange(groupSizes.filter((n) => n > 0));
  const perEngineSizes = matrix.prompts.flatMap((prompt) =>
    prompt.byEngine.map((cell) => cell.answers).filter((n) => n > 0),
  );
  const perEngine = sampleRange(perEngineSizes);
  const allThin = thinness(matrix.prompts.map((p) => p.answers)) === 'all';
  const perEngineThin = thinness(perEngineSizes) === 'all';
  const differing = matrix.prompts.filter((prompt) =>
    enginesDiffer(prompt.byEngine),
  ).length;
  const missing = promptList.items.length - matrix.prompts.length;

  return (
    <PageShell range={matrix.range} computedAt={matrix.generatedAt} zone={zone}>
      <PageTitle title="Prompts">
        Which questions bring up which brands, and how stable are the answers?{' '}
        {plural(promptList.items.length, 'fixed question')}; each cell is the
        share of a prompt&rsquo;s answers that name the brand.
      </PageTitle>

      {!answers ? (
        <EmptyState title="No answers in this date range.">
          The matrix has a row for every prompt that has answers. Choose the
          whole period in the header to see all of them.
        </EmptyState>
      ) : (
        <>
          <section>
            {allThin ? (
              <ThinNotice>
                Every cell rests on {amount(answers, 'answer')}, and{' '}
                {groups
                  ? `a prompt’s disagreement rate on ${amount(groups, 'group')}`
                  : 'no prompt has a repeated question yet'}
                : this whole matrix is thin. It shows where to look, not settled
                rates.
              </ThinNotice>
            ) : null}
            <PromptMatrix
              matrix={matrix}
              byPrompt={volatility.byPrompt}
              brands={brands}
              numbers={numbers}
              range={range}
              allThin={allThin}
              rowSamples={answers.min !== answers.max}
              groupsThin={thinness(groupSizes) === 'all'}
            />
            <p
              className="cap"
              style={{
                margin: '12px 0 0',
                display: 'flex',
                flexWrap: 'wrap',
                gap: '4px 14px',
                alignItems: 'center',
              }}
            >
              Percent of the prompt&rsquo;s{' '}
              {answers.min === answers.max ? `${count(answers.min)} ` : ''}
              answers that name the brand:
              {STEPS.map(([step, label]) => (
                <span key={step}>
                  <i className={`key ${step}`} />
                  {label}
                </span>
              ))}
            </p>
            <p className="cap" style={{ margin: '6px 0 0' }}>
              A cell opens the answers to that prompt that name that brand.
              Columns run from the most named brand to the least. On a narrow
              screen the prompt column stays in place and the brands scroll
              sideways.
              {missing > 0
                ? ` ${plural(missing, 'prompt')} of ${count(promptList.items.length)} ${missing === 1 ? 'has' : 'have'} no answers in this date range and ${missing === 1 ? 'is' : 'are'} left out.`
                : ''}
            </p>
          </section>

          <Section
            title="The most named brand of each prompt"
            description={
              <>
                Overall and per engine. On {count(differing)} of{' '}
                {plural(matrix.prompts.length, 'prompt')} the engines do not
                share one most named brand
                {perEngine
                  ? `, and a single engine’s entry rests on ${amount(perEngine, 'answer')}`
                  : ''}
                .
              </>
            }
          >
            {perEngine && perEngineThin ? (
              <ThinNotice>
                {allThin
                  ? `Per engine, each entry rests on ${amount(perEngine, 'answer')}; overall, on ${between(answers)}. All thin.`
                  : `Per engine, each entry rests on ${amount(perEngine, 'answer')}: all of those are thin. Overall, an entry rests on ${between(answers)}.`}
              </ThinNotice>
            ) : null}
            <MostNamedTable
              matrix={matrix}
              brands={brands}
              numbers={numbers}
              range={range}
              quiet={{ overall: allThin, perEngine: perEngineThin }}
            />
          </Section>
        </>
      )}
    </PageShell>
  );
}
