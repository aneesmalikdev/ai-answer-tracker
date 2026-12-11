import type { VolatilityResponse } from '@tracker/core';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { withQuery } from '@/lib/api';
import { ENGINES } from '@/lib/engines';
import { THIN, count, dateTime, percent } from '@/lib/format';
import { groupsPerSquare, inWords, squares } from '@/lib/overview';
import type { DateRange } from '@/lib/params';
import { cx } from '@/lib/utils';

/** "Twenty buyer questions go to four AI engines every 6 hours." */
function schedule(prompts: number, engines: number): string {
  const questions = `${inWords(prompts)} buyer ${prompts === 1 ? 'question goes' : 'questions go'}`;
  const sentence = `${questions} to ${inWords(engines)} AI ${engines === 1 ? 'engine' : 'engines'} every 6 hours.`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/** The amber mark of a value that rests on fewer than 30 groups. */
function Thin({ children }: { children: ReactNode }) {
  return (
    <span className="n thin" style={{ display: 'inline' }}>
      ◌ {children}
    </span>
  );
}

/**
 * The finding the site leads with: how often an engine, asked the same
 * question again on the same day, named a different brand first. Beside the
 * sentence, the figure and one row of squares per engine, one square per
 * repeated question.
 */
export function Hero({
  projectName,
  computedAt,
  zone,
  volatility,
  prompts,
  range,
}: {
  projectName: string;
  computedAt: string;
  /** The reader's time zone. */
  zone: string;
  volatility: VolatilityResponse;
  /** The prompts asked in each run. */
  prompts: number;
  range: DateRange;
}) {
  const { disagreementRate: rate, setSimilarity, answers } = volatility.overall;
  const measured = rate.n > 0;
  const thin = measured && rate.n < THIN;
  const figure = percent(rate.value);
  const per = groupsPerSquare(
    Math.max(0, ...volatility.byEngine.map((e) => e.disagreementRate.n)),
  );

  return (
    <section className="hero">
      <div>
        <p className="kick">
          <i />
          Updated {dateTime(computedAt, zone)} · {projectName}
        </p>
        {measured ? (
          <h1 className="h1">
            Asked the same question again on the same day, an engine named a
            different brand first in <em>{figure}</em> of cases.
          </h1>
        ) : (
          <h1 className="h1">
            No question has been asked twice on the same day in this date range
            yet, so there is no repeated answer to compare.
          </h1>
        )}
        <p className="hsub">
          {measured ? (
            <>
              <b>
                {count(rate.count)} of {count(rate.n)}
              </b>{' '}
              repeated questions: the same prompt, to the same engine, on the
              same day, counted over {count(answers)} answers.{' '}
              {thin ? (
                <>
                  <Thin>thin sample</Thin>{' '}
                </>
              ) : null}
              On a scale from 0 to 1, the sets of brands named within such a
              group are {setSimilarity.value?.toFixed(2)} alike{' '}
              <span className="mono">(n {count(setSimilarity.n)})</span>.{' '}
            </>
          ) : null}
          {schedule(prompts, volatility.engines.length)}
        </p>
        <p
          className="hsub"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '6px 18px',
            marginTop: 10,
          }}
        >
          <Link href={withQuery('/prompts', range)}>Per prompt</Link>
          <Link href={withQuery('/engines', range)}>Per engine</Link>
          <Link href={withQuery('/about', range)}>How this is measured</Link>
        </p>
      </div>
      <div className="pnl">
        {/* On a phone the panel is one column, but its key spans two, which
            makes a second one: these two then take the full width. */}
        <div className="max-[720px]:col-span-2">
          <div className="pbig">{figure}</div>
          <div className="pbl">
            <b>
              {measured
                ? `${count(rate.count)} / ${count(rate.n)} groups`
                : 'no repeated question yet'}
            </b>
            where the first brand changed within a day
          </div>
        </div>
        <div className="wf max-[720px]:col-span-2">
          {volatility.byEngine.map((entry) => {
            const engine = ENGINES[entry.engineId];
            const { count: changed, n } = entry.disagreementRate;
            const row = squares(changed, n, per);
            // A thin engine among solid ones gets its own mark. When the whole
            // panel is thin, one notice under it says so.
            const mark = n > 0 && n < THIN && !thin;
            return (
              <div key={entry.engineId} className={cx('wr', engine.className)}>
                <span className="nm">
                  <i className="ek" />
                  {engine.name}
                </span>
                {n > 0 ? (
                  <div
                    className="sqs"
                    role="img"
                    aria-label={`${engine.name}: ${count(changed)} of ${count(n)} groups changed their first brand`}
                  >
                    {Array.from({ length: row.total }, (_, i) => (
                      <i key={i} className={i < row.on ? 'sq on' : 'sq'} />
                    ))}
                  </div>
                ) : (
                  <span className="wnone">– no repeated question yet</span>
                )}
                <span
                  className="ct"
                  title={mark ? 'Thin sample: fewer than 30 groups' : undefined}
                  style={
                    mark
                      ? {
                          display: 'flex',
                          justifyContent: 'flex-end',
                          whiteSpace: 'nowrap',
                          color: 'var(--thin)',
                        }
                      : undefined
                  }
                >
                  {n > 0
                    ? `${mark ? '◌ ' : ''}${count(changed)} of ${count(n)}`
                    : ''}
                </span>
              </div>
            );
          })}
        </div>
        <div className="wkey">
          <span>
            <i />
            first brand changed
          </span>
          <span>
            <i className="off" />
            same first brand
          </span>
          <span>
            {per === 1
              ? 'one square = one prompt on one engine on one day'
              : `one square = ${count(per)} groups (a prompt on one engine on one day), rounded`}
          </span>
          {thin ? (
            <Thin>
              thin sample: every count here rests on fewer than {THIN} groups
            </Thin>
          ) : null}
        </div>
      </div>
    </section>
  );
}
