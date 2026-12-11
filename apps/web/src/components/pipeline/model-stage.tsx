import type { PerceptionResponse } from '@tracker/core';
import { FigureTile } from '@/components/stat-tile';
import { NONE, count, mean, rate, usd } from '@/lib/format';
import { percentiles } from '@/lib/pipeline';

/**
 * The model stage in six tiles: answers read, waiting, failed, its latency,
 * its estimated cost, and the model. These are counted about the stage; they
 * are not readings.
 */
export function ModelStage({
  coverage,
  stage,
}: Pick<PerceptionResponse, 'coverage' | 'stage'>) {
  const latency = percentiles(stage.latencyMs, 'no answer read with a time');
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))',
        gap: 10,
      }}
    >
      <FigureTile
        label="Answers read"
        view={rate(coverage, { why: 'no answers' })}
      />
      <FigureTile
        label="Waiting"
        view={{
          value: count(stage.waiting),
          sample: 'answers not read yet',
          className: '',
        }}
      />
      <FigureTile
        label="Failed"
        view={{
          value: count(stage.failed),
          sample: 'answers the model could not read',
          className: '',
        }}
      />
      <FigureTile
        label="Latency, median"
        view={{
          value: latency.p50,
          sample:
            latency.className === 'nd'
              ? latency.sample
              : `${latency.sample} · 95th pct. ${latency.p95}`,
          className: latency.className,
        }}
      />
      <FigureTile
        label="Est. cost per 1,000 read"
        view={mean(stage.costPer1000Usd, {
          format: usd,
          why: 'no answer read with a cost',
        })}
      />
      <div className={stage.models.length > 0 ? 'tile' : 'tile nd'}>
        <div style={{ fontWeight: 600, fontSize: 13 }}>Model</div>
        {stage.models.length > 0 ? (
          <div
            className="mono"
            style={{
              fontSize: 14,
              padding: '8px 0 4px',
              overflowWrap: 'anywhere',
            }}
          >
            {stage.models.join(', ')}
          </div>
        ) : (
          <>
            <div className="big num">{NONE}</div>
            <span className="n">no answer read yet</span>
          </>
        )}
      </div>
    </div>
  );
}
