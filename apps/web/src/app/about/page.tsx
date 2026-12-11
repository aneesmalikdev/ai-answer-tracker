import { MAX_STRENGTHS } from '@tracker/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthorProfiles } from '@/components/author-links';
import { AutoAddedBadge } from '@/components/badge';
import { EngineName } from '@/components/engine-name';
import { PageShell } from '@/components/page-shell';
import { Reading } from '@/components/reading';
import { FigureTile } from '@/components/stat-tile';
import {
  getBrands,
  getPerception,
  getPipeline,
  getProject,
  getPrompts,
  getVisibility,
  withQuery,
} from '@/lib/api';
import { NONE, THIN, count, day, mean, usd } from '@/lib/format';
import { toRange } from '@/lib/params';
import { autoAdded, inWords, nameList, shareText } from '@/lib/method';
import { AUTHOR_EMAIL, AUTHOR_NAME, REPOSITORY_URL } from '@/lib/site';
import { readZone } from '@/lib/zone-server';

export const metadata: Metadata = { title: 'Method' };

// The collector's schedule, which no API route returns. It is set in
// infra/setup.sh.
const HOURS_BETWEEN_RUNS = 6;
const RUNS_PER_DAY = 24 / HOURS_BETWEEN_RUNS;
/** Under this many days the page calls the period short. */
const SHORT_PERIOD_DAYS = 90;

export default async function AboutPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // The page describes the whole period; a range in the address is only
  // carried along by its link.
  const linkRange = toRange(await searchParams);
  const project = await getProject();
  const zone = await readZone();
  const [visibility, prompts, brands, pipeline, perception] = await Promise.all(
    [
      getVisibility(project.id),
      getPrompts(project.id),
      getBrands(project.id),
      getPipeline(project.id),
      getPerception(project.id),
    ],
  );
  const { engines, range } = visibility;
  const asked = prompts.items.filter((prompt) => prompt.active).length;
  const days = visibility.days.length;
  const { promotion, stage } = perception;
  const added = autoAdded(brands.items, zone);
  const models = stage.models.join(', ') || 'a language model';
  const callCost = mean(pipeline.overall.costPer1000CallsUsd, { format: usd });
  const stageCost = mean(stage.costPer1000Usd, { format: usd });

  return (
    <PageShell range={range} computedAt={visibility.generatedAt} zone={zone}>
      <div className="prose" style={{ padding: '44px 0 0' }}>
        <h1
          style={{
            fontSize: 'clamp(28px,4vw,40px)',
            lineHeight: 1.12,
            letterSpacing: '-0.025em',
            fontWeight: 650,
            margin: 0,
          }}
        >
          Method and limits
        </h1>
        <p style={{ fontSize: 17, color: 'var(--muted-foreground)' }}>
          How this is measured, what each number means, and what it cannot tell
          you.
        </p>

        <h2>What is measured</h2>
        <p>
          A fixed list of {count(asked)} buyer-style questions is sent to{' '}
          {inWords(engines.length)} AI engines every {HOURS_BETWEEN_RUNS} hours.
          Every answer is stored. A fixed-rule parser finds which tracked brands
          each answer names and in what order, and records the sources the
          answer cites. A second language model then reads how each answer
          speaks about each brand.
        </p>
        <p>
          One round of all prompts on all engines is a run. A full day is{' '}
          {RUNS_PER_DAY} runs, or {count(RUNS_PER_DAY * asked * engines.length)}{' '}
          answers. The newest day is always incomplete, and a day on which an
          engine failed has fewer answers; the charts say so.
        </p>

        <h2>The engines</h2>
        <p>
          The answers come from each provider&apos;s API with web search
          switched on. They do not come from the consumer apps, and can differ
          from what a person sees there.
        </p>
        <ul
          style={{
            listStyle: 'none',
            padding: 0,
            margin: 0,
            display: 'grid',
            gap: 8,
          }}
        >
          {engines.map((engine) => (
            <li key={engine.id}>
              <EngineName
                id={engine.id}
                label={engine.label}
                model={engine.model}
              />
            </li>
          ))}
        </ul>

        <h2>The numbers</h2>
        <p>
          Every rate is a count out of a sample, and the sample is printed with
          it. A value that rests on fewer than {THIN} answers is marked ◌ as
          thin. A dash means nothing was measured; 0% means it was looked for
          and not found.
        </p>
        <dl>
          <dt>Mention rate</dt>
          <dd>Answers that name the brand, out of all answers counted.</dd>
          <dt>Average position</dt>
          <dd>
            The mean order of first appearance, over answers that name the
            brand. The first tracked brand named is position 1; lower is
            earlier.
          </dd>
          <dt>First-place share</dt>
          <dd>
            Answers where the brand is named first, out of answers that name any
            tracked brand.
          </dd>
          <dt>Share of voice</dt>
          <dd>
            The brand&apos;s mentions out of all brands&apos; mentions. The
            shares add up to 100%.
          </dd>
          <dt>Top-three rate</dt>
          <dd>
            Answers where its position is 3 or better, out of answers that name
            it.
          </dd>
          <dt>Cited rate</dt>
          <dd>
            Answers that name the brand and also cite its own site, out of
            answers that name it.
          </dd>
          <dt>Disagreement rate</dt>
          <dd>
            A group is the answers to one prompt from one engine on one day. The
            rate is the groups whose answers do not all name the same first
            brand, out of groups with 2 or more answers.
          </dd>
          <dt>Set similarity</dt>
          <dd>
            How alike the sets of named brands are, from 0 to 1, where 1 means
            always the same brands. Used inside groups, and between two engines
            asked the same question at the same moment.
          </dd>
          <dt>Same first brand</dt>
          <dd>
            Of two engines asked the same question at the same moment: how often
            both name the same first brand, or both name none.
          </dd>
          <dt>Most named brand of a prompt</dt>
          <dd>The brand named in the most answers to that prompt.</dd>
          <dt>Net sentiment</dt>
          <dd>
            Positive readings minus negative ones, divided by all readings. From
            −1 to +1. A model&apos;s reading.
          </dd>
          <dt>Recommended rate</dt>
          <dd>
            Mentions read as &ldquo;top pick&rdquo; or
            &ldquo;recommended&rdquo;, out of mentions read. A model&apos;s
            reading.
          </dd>
        </dl>
        <p>
          Answer length is in characters. Latency covers successful calls only.
          Cost per 1,000 calls is averaged over the calls that have a cost, so
          failed calls are not in it.
        </p>

        <h2>How the brand list grows</h2>
        <p>
          The model also lists the products an answer names that are not
          tracked. Once a day, a product named in at least{' '}
          {shareText(promotion.minShare)} of the answers read in the last{' '}
          {promotion.windowDays} days, and in at least {promotion.minAnswers} of
          them, becomes a tracked brand; at most {count(promotion.maxPerRun)}{' '}
          are added per day. A product is counted under every name that holds
          its name, so &ldquo;Acme&rdquo; also counts the answers that list
          &ldquo;Acme AI&rdquo;. Its mentions are then counted back through
          every stored answer, so a new brand has its history at once; its
          readings follow a few minutes later. A short ignore list holds names
          that are not products of this kind.
        </p>
        <p>
          A product over the line waits for a person, for one stated reason,
          when its name shares words with a tracked brand or with a product
          added in the same run, when it holds or sits inside an ignored name,
          or when it may be an ordinary word: the parser finds it in far more
          answers than the model listed it in.
        </p>
        <p>
          {added.firstDay ? (
            <>
              The rule added its first{' '}
              {added.firstNames.length === 1
                ? 'brand'
                : `${inWords(added.firstNames.length)} brands`}{' '}
              on {day(added.firstDay)}: {nameList(added.firstNames)}.{' '}
              {added.total > added.firstNames.length
                ? `It has added ${count(added.total)} in all. `
                : null}
              The other {count(added.manual)} tracked{' '}
              {added.manual === 1 ? 'brand was' : 'brands were'} added by a
              person. A brand added by the rule carries the mark{' '}
            </>
          ) : (
            <>
              The rule has not added a brand yet: all{' '}
              {count(brands.items.length)} tracked brands were added by a
              person. A brand added by the rule will carry the mark{' '}
            </>
          )}
          <AutoAddedBadge />.
        </p>

        <h2>The model stage, and how far to trust it</h2>
        <Reading style={{ fontSize: 14.5 }}>
          <p style={{ margin: '8px 0 0' }}>
            For each mention, {models} assigns a sentiment, a role, up to{' '}
            {inWords(MAX_STRENGTHS)} strengths from a fixed list, an optional
            &ldquo;best for&rdquo; phrase, and a quote as evidence. The quote is
            kept only when it is found word for word in the answer. Everything
            else in a reading is a judgement that cannot be checked against the
            answer, and it can be wrong. Wherever a reading appears, it sits in
            a block like this one.
          </p>
          <div style={{ marginTop: 14 }}>
            <FigureTile
              label="Agreement with labels made by hand"
              view={{
                value: NONE,
                sample: 'not measured yet',
                className: 'nd',
              }}
              note="A sample of readings will be labelled by a person and compared. Until then, treat the readings as indicative."
            />
          </div>
        </Reading>

        <h2>Limits</h2>
        <ul>
          <li>The answers come from APIs, not from the consumer apps.</li>
          <li>
            Every call is in English, from one region, with no user history.
          </li>
          <li>
            The parser finds only listed names, and a brand name that is also a
            word can match by mistake.
          </li>
          {range.firstDay && range.lastDay ? (
            <li>
              {days < SHORT_PERIOD_DAYS
                ? 'The period is short: '
                : 'The period covers '}
              {count(days)} {days === 1 ? 'day' : 'days'} with answers, from{' '}
              {day(range.firstDay)} to {day(range.lastDay)}.
            </li>
          ) : (
            <li>No answers have been collected yet.</li>
          )}
          <li>Costs are estimates from price lists.</li>
          <li>
            For Perplexity the list of sources is every search result, not only
            what the answer cites.
          </li>
          <li>
            Gemini&apos;s links are redirect addresses, so only the domain is
            reliable.
          </li>
          <li>
            The kind of a site comes from a short hand-made list, so most sites
            are &ldquo;other&rdquo;.
          </li>
          <li>
            A model reading cannot be checked against the answer except for its
            quote.
          </li>
        </ul>

        <h2>Estimated costs</h2>
        <p>
          {callCost.className === 'nd'
            ? 'Calling the engines has no cost estimate yet, because no call has a cost'
            : `Calling the engines costs an estimated ${callCost.value} per 1,000 calls (${count(callCost.n)} calls with a cost)`}
          ;{' '}
          {stageCost.className === 'nd'
            ? 'the model stage has no estimate yet, because no answer it read has a cost'
            : `the model stage an estimated ${stageCost.value} per 1,000 answers read (${count(stageCost.n)} answers with a cost)`}
          . The estimates come from the providers&apos; price lists, not from
          invoices. The{' '}
          <Link href={withQuery('/pipeline', linkRange)}>Pipeline</Link> page
          has them per engine.
        </p>

        <h2>Source code</h2>
        <p>
          The project is open source and independent. The collector, the parser,
          the model stage, and this site are in one repository
          {REPOSITORY_URL ? (
            <>
              : <a href={REPOSITORY_URL}>source code</a>
            </>
          ) : (
            '; it is not published yet'
          )}
          .
        </p>

        <h2>Who built it</h2>
        <p>
          {AUTHOR_NAME} built the tracker and this site. Questions, corrections,
          and ideas are welcome at{' '}
          <a href={`mailto:${AUTHOR_EMAIL}`}>{AUTHOR_EMAIL}</a>. Also on{' '}
          <AuthorProfiles />.
        </p>
      </div>
    </PageShell>
  );
}
