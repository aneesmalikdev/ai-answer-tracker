import {
  OTHER_PRODUCT_LIMIT,
  type EngineId,
  type PerceptionResponse,
} from '@tracker/core';
import { RateCell } from '@/components/cells';
import { EngineHeader } from '@/components/engine-name';
import { Reading } from '@/components/reading';
import { Section } from '@/components/section';
import { count, percent } from '@/lib/format';
import { lineDistance, nextRunText } from '@/lib/overview';

/**
 * The products the answers name that are not tracked, and how far each is
 * from the line that makes a product a tracked brand. The list is a model's
 * reading of the answers, so it sits in a reading block.
 */
export function NotTracked({
  perception,
  engines,
}: {
  perception: PerceptionResponse;
  /** The engines in the API's order, each with its answers in the range. */
  engines: { id: EngineId; answers: number }[];
}) {
  const { others, promotion, coverage } = perception;
  const read = coverage.count;
  // While the model stage is behind, an engine's answers are more than its
  // read answers, so the headings do not claim them as the sample.
  const complete = coverage.count === coverage.n;
  const rule = (
    <>
      Once a day, a product named in at least {percent(promotion.minShare)} of
      the answers read in the last {count(promotion.windowDays)} days, and in at
      least {count(promotion.minAnswers)} of them, becomes a tracked brand.
    </>
  );
  const over = others.filter(
    (product) => lineDistance(product.windowAnswers, promotion.line).over,
  ).length;

  if (others.length === 0) {
    return (
      <Section
        title="Not tracked yet"
        description={
          <>
            The products that the answers mention and this site does not track,
            at most the {OTHER_PRODUCT_LIMIT} most named. {rule}
          </>
        }
      >
        <Reading tag="Listed by a language model">
          <p className="cap" style={{ margin: '6px 0 0', maxWidth: '84ch' }}>
            {read > 0
              ? `The ${count(read)} answers read in this date range name no product that is not tracked.`
              : 'The model stage has not read an answer in this date range yet.'}
          </p>
        </Reading>
      </Section>
    );
  }

  return (
    <Section
      title="Not tracked yet"
      description={
        <>
          {others.length >= OTHER_PRODUCT_LIMIT
            ? `The ${OTHER_PRODUCT_LIMIT} most named products that the answers mention and this site does not track; the list is cut at ${OTHER_PRODUCT_LIMIT}, so it is not all of them.`
            : `The ${count(others.length)} products that the answers mention and this site does not track, the most named first; the list holds at most ${OTHER_PRODUCT_LIMIT}.`}{' '}
          {rule}
        </>
      }
    >
      <Reading tag="Listed by a language model">
        <p className="cap" style={{ margin: '6px 0 14px', maxWidth: '84ch' }}>
          The line drawn in the last column stands at {count(promotion.line)}{' '}
          answers: {percent(promotion.minShare)} of the{' '}
          {count(promotion.sample)} answers read in the last{' '}
          {count(promotion.windowDays)} days, and never fewer than{' '}
          {count(promotion.minAnswers)}.{' '}
          {over === 0
            ? 'No product is at or over it, which is the normal state.'
            : over === 1
              ? 'One product is at or over it.'
              : `${count(over)} products are at or over it.`}{' '}
          A product at or over it is added at the next daily run, at most{' '}
          {count(promotion.maxPerRun)} a run, or waits for a person for one
          reason: its name shares words with a tracked brand or with a product
          the rule takes first; it holds or sits inside an ignored name; or it
          may be an ordinary word. The last column says which. A product counts
          under every name that holds its name. The share and the counts per
          engine cover the date range shown; the distance counts the last{' '}
          {count(promotion.windowDays)} days, as the rule does, so the two can
          differ.
        </p>
        <div className="tw scroll">
          <table className="t">
            <thead>
              <tr>
                <th scope="col" className="l pin">
                  Product
                </th>
                <th scope="col">
                  Share of answers
                  <small>
                    of {count(read)}
                    {complete ? '' : ' read'}
                  </small>
                </th>
                {engines.map((engine) => (
                  <EngineHeader
                    key={engine.id}
                    id={engine.id}
                    {...(complete ? { answers: engine.answers } : {})}
                    sub={
                      complete
                        ? `answers, of ${count(engine.answers)}`
                        : 'read answers'
                    }
                  />
                ))}
                <th scope="col">
                  Distance from the line
                  <small>
                    0 · line at {count(promotion.line)} ·{' '}
                    {count(promotion.line * 2)} answers in{' '}
                    {count(promotion.windowDays)} days
                  </small>
                </th>
              </tr>
            </thead>
            <tbody>
              {others.map((product) => {
                const distance = lineDistance(
                  product.windowAnswers,
                  promotion.line,
                );
                return (
                  <tr key={product.name}>
                    <td className="l pin">{product.name}</td>
                    <RateCell
                      rate={product.answers}
                      sample={`${count(product.answers.count)} answers`}
                    />
                    {product.byEngine.map((entry) => (
                      <td key={entry.engineId}>{count(entry.answers)}</td>
                    ))}
                    {distance.none ? (
                      <td className="nd">
                        <span className="num">–</span>
                        <span className="n">not counted in the window</span>
                      </td>
                    ) : (
                      <td>
                        <div className={distance.over ? 'dl over' : 'dl'}>
                          <i style={{ width: distance.width }} />
                        </div>
                        <span className="n">
                          {distance.text}: {count(product.windowAnswers)} of{' '}
                          {count(promotion.line)}
                        </span>
                        {distance.over ? (
                          // Wrapped, so a long reason does not widen the column.
                          <span
                            className="n"
                            style={{
                              whiteSpace: 'normal',
                              maxWidth: '30ch',
                              marginLeft: 'auto',
                            }}
                          >
                            {nextRunText(
                              product.nextRun,
                              promotion.maxPerRun,
                            ) ?? 'waits for the next daily run'}
                          </span>
                        ) : null}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Reading>
    </Section>
  );
}
