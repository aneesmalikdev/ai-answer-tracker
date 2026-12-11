import type { PerceptionResponse } from '@tracker/core';
import { Bar } from '@/components/cells';
import { EngineName } from '@/components/engine-name';
import { Reading } from '@/components/reading';
import {
  Key,
  ReadingCells,
  ReadingHeadings,
  StackBar,
} from '@/components/reading-bars';
import { Subheading } from '@/components/section';
import { STRENGTH_LABELS, bestForExamples } from '@/lib/brand';
import { count, percent } from '@/lib/format';
import { reading, type ReadingSegment } from '@/lib/readings';

type BrandPerception = PerceptionResponse['brands'][number];

/** A bar in parts, and under it each part with its count and its share. */
function Mix({ segments }: { segments: ReadingSegment[] }) {
  return (
    <>
      <StackBar segments={segments} wide />
      <table className="t" style={{ marginTop: 6 }}>
        <tbody>
          {segments.map((segment) => (
            <tr key={segment.className}>
              <td className="l">
                <Key color={segment.className.replace('sg ', '')} />
                {segment.label}
              </td>
              <td>
                <span className="num">{segment.count}</span>
              </td>
              <td style={{ width: 64 }}>{segment.share}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * How the model stage read the mentions of one brand: role, sentiment, the
 * strengths the answers give it, up to three "best for" phrases as quotes,
 * and the same reading per engine. All of it is a model's judgement.
 */
export function BrandReading({
  perception,
  models,
}: {
  /** The brand's entry in the perception response. */
  perception: BrandPerception;
  /** The model ids of the model stage. */
  models: string[];
}) {
  const view = reading(perception.overall);
  const analysed = perception.overall.analysed;

  if (view.none) {
    return (
      <Reading tag="Not read yet">
        <p className="cap" style={{ margin: '6px 0 0', maxWidth: '84ch' }}>
          {perception.overall.mentions > 0
            ? `The model stage has not read any of the ${view.mentions} mentions in this date range yet.`
            : 'No answer in this date range names the brand, so there is nothing to read.'}
        </p>
      </Reading>
    );
  }

  const sample = (
    <span className="cap" style={{ fontWeight: 400 }}>
      of {view.analysed} mentions read
    </span>
  );
  const bestFor = bestForExamples(perception.bestFor.map((f) => f.phrase));

  return (
    <Reading>
      <p className="cap" style={{ margin: '6px 0 18px', maxWidth: '84ch' }}>
        {models.length > 0 ? models.join(', ') : 'A second model'} read{' '}
        {view.analysed} of {view.mentions} mentions. These are judgements, not
        counts, and can be wrong.
      </p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,300px),1fr))',
          gap: '24px 40px',
        }}
      >
        <div>
          <Subheading style={{ marginTop: 0 }}>Role {sample}</Subheading>
          <Mix segments={view.roles} />
          <Subheading>Sentiment {sample}</Subheading>
          <Mix segments={view.sentiment} />
          <p className="cap" style={{ margin: '10px 0 0' }}>
            Net sentiment{' '}
            <b style={{ color: 'var(--foreground)' }}>{view.net.value}</b> on a
            scale from −1 to +1 ({view.net.sample}
            {view.net.className === 'thin' ? ', ◌ thin sample' : ''}). Top pick
            or recommended:{' '}
            <b style={{ color: 'var(--foreground)' }}>
              {view.recommended.value}
            </b>{' '}
            ({view.recommended.sample}).
          </p>
        </div>
        <div>
          <Subheading style={{ marginTop: 0 }}>
            Strengths named{' '}
            <span className="cap" style={{ fontWeight: 400 }}>
              mentions, of {view.analysed} read
            </span>
          </Subheading>
          {perception.strengths.length > 0 ? (
            <table className="t">
              <tbody>
                {perception.strengths.map((entry) => (
                  <tr key={entry.strength}>
                    <td className="l">{STRENGTH_LABELS[entry.strength]}</td>
                    <td style={{ width: '45%' }}>
                      <Bar
                        width={entry.mentions / analysed}
                        style={{ width: '100%', height: 8, margin: '5px 0 0' }}
                        fill="var(--reading)"
                      />
                    </td>
                    <td>
                      <span className="num">{count(entry.mentions)}</span>
                    </td>
                    <td style={{ width: 56 }}>
                      {percent(entry.mentions / analysed)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="cap" style={{ margin: 0 }}>
              No reading names a strength.
            </p>
          )}
        </div>
        <div>
          <Subheading style={{ marginTop: 0 }}>
            &quot;Best for&quot;, in the answers&apos; words
          </Subheading>
          {bestFor.shown.length > 0 ? (
            <>
              <p className="cap" style={{ margin: '0 0 12px' }}>
                Examples, not a ranking. Phrases that repeat another are left
                out
                {bestFor.repeats > 0 ? ` (${count(bestFor.repeats)} here)` : ''}
                .
              </p>
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
              >
                {bestFor.shown.map((phrase) => (
                  <blockquote
                    key={phrase}
                    style={{ fontSize: 16, lineHeight: 1.4 }}
                  >
                    &quot;{phrase}&quot;
                  </blockquote>
                ))}
              </div>
            </>
          ) : (
            <p className="cap" style={{ margin: 0 }}>
              No reading says who or what the brand suits.
            </p>
          )}
        </div>
      </div>
      <Subheading>Per engine</Subheading>
      <div className="tw">
        <table className="t">
          <thead>
            <tr>
              <th scope="col" className="l pin">
                Engine
              </th>
              <ReadingHeadings />
            </tr>
          </thead>
          <tbody>
            {perception.byEngine.map((entry) => (
              <tr key={entry.engineId}>
                <td className="l pin">
                  <EngineName id={entry.engineId} />
                </td>
                <ReadingCells view={reading(entry)} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Reading>
  );
}
