import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { PageTitle } from '@/components/page-title';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getProject, getVisibility } from '@/lib/api';
import { REPOSITORY_URL } from '@/lib/site';

export const metadata: Metadata = { title: 'About' };

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id}>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 id={id}>{title}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="max-w-3xl space-y-3 text-[0.9375rem] leading-relaxed">
          {children}
        </CardContent>
      </Card>
    </section>
  );
}

function Term({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-medium">{name}</dt>
      <dd className="text-muted-foreground">{children}</dd>
    </div>
  );
}

export default async function AboutPage() {
  const project = await getProject();
  const { engines } = await getVisibility(project.id);

  return (
    <>
      <PageTitle title="How it is measured">
        What is asked, what is stored, how each number is defined, and what the
        numbers cannot tell you.
      </PageTitle>

      <div className="space-y-8">
        <Section id="method" title="Method">
          <p>
            A fixed list of questions, written the way a buyer would ask them,
            is sent to each engine every 6 hours. Each question is sent on its
            own, with no earlier conversation and no instructions besides the
            question.
          </p>
          <p>
            Every answer is stored as the provider returned it, with the sources
            it cited, how long the call took, how many tries it needed, and its
            token counts. A parser then searches the answer for the tracked
            brands. It matches a brand&apos;s name or one of its listed aliases
            as a whole word, and ignores names that appear only inside a link.
          </p>
          <p>The engines, as they are called:</p>
          <ul className="list-disc space-y-1 pl-5">
            {engines.map((engine) => (
              <li key={engine.id}>
                {engine.label}, model{' '}
                <code className="text-[0.875em]">{engine.model}</code>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="definitions" title="Definitions">
          <dl className="space-y-3">
            <Term name="Answer">
              A call that succeeded and whose text has been analysed. Failed
              calls are counted on the Pipeline page and nowhere else.
            </Term>
            <Term name="Day">
              The UTC date of the run an answer belongs to.
            </Term>
            <Term name="Mention rate">
              Answers that name the brand, divided by all answers in the same
              slice (an engine, a day, or everything).
            </Term>
            <Term name="Position">
              The order in which tracked brands first appear in an answer. The
              first one named has position 1.
            </Term>
            <Term name="Named first">
              Answers where the brand has position 1, divided by the answers
              that name at least one tracked brand.
            </Term>
            <Term name="Disagreement rate">
              Take every question one engine was asked more than once on the
              same day. The rate is the share of those where its answers did not
              all name the same brand first. An answer with no tracked brand
              counts as its own answer.
            </Term>
            <Term name="Set similarity">
              For the same repeated questions, how much the sets of brands named
              overlap: the brands in both answers divided by the brands in
              either, averaged over every pair. 1 means the same brands every
              time.
            </Term>
            <Term name="Sample size">
              Printed with every figure, as &ldquo;12 of 19&rdquo; or &ldquo;n =
              19&rdquo;. A percentage on a handful of answers can move a lot
              with one more answer.
            </Term>
          </dl>
        </Section>

        <Section id="limits" title="Limits">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              Answers come from each provider&apos;s API with web search turned
              on. The consumer apps of the same companies use other models,
              settings, and instructions, and can answer differently.
            </li>
            <li>
              Every call is made from one cloud region, in English, with no user
              history. Answers can differ by place, language, and person.
            </li>
            <li>
              The parser finds only the brands on its list, by name. A brand
              that is described without being named, or misspelt, is missed, and
              brands not on the list are not counted at all.
            </li>
            <li>
              The sample is small and covers a short period. The dates and
              counts are printed with every figure; read each number with them.
            </li>
            <li>
              Being named is not being recommended. The parser does not judge
              whether an answer speaks well or badly of a brand.
            </li>
            <li>
              Costs are estimates from published prices, not amounts billed.
            </li>
          </ul>
        </Section>

        <Section id="source" title="Source">
          <p>
            The collector, the parser, the API, and this site are in one
            repository:{' '}
            <a href={REPOSITORY_URL} className="underline">
              {REPOSITORY_URL.replace('https://', '')}
            </a>
            . It is an independent project and is not affiliated with any
            company named on this site.
          </p>
        </Section>
      </div>
    </>
  );
}
