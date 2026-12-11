import type { EngineRef, PipelineResponse } from '@tracker/core';
import Link from 'next/link';
import { MeanCell, RateCell, ValueCell } from '@/components/cells';
import { EngineName } from '@/components/engine-name';
import { withQuery } from '@/lib/api';
import { count, usd } from '@/lib/format';
import type { DateRange } from '@/lib/params';
import { failedCalls, percentiles } from '@/lib/pipeline';

/**
 * The calls of each engine: how many, how many succeeded and failed, the
 * tries, the latency of the successful ones, and the estimated cost. A failed
 * count opens those calls in the answers list.
 */
export function EngineTable({
  rows,
  engines,
  range,
}: {
  rows: PipelineResponse['byEngine'];
  engines: EngineRef[];
  range: DateRange;
}) {
  return (
    <div className="tw">
      <table className="t">
        <thead>
          <tr>
            <th scope="col" className="l pin">
              Engine
            </th>
            <th scope="col">Calls</th>
            <th scope="col">
              Succeeded<small>ok / calls</small>
            </th>
            <th scope="col">Failed</th>
            <th scope="col">
              Tries per call<small>mean</small>
            </th>
            <th scope="col">
              Needed a retry<small>calls / calls</small>
            </th>
            <th scope="col">Latency, median</th>
            <th scope="col">
              Latency, 95th pct.<small>successful calls</small>
            </th>
            <th scope="col">
              Est. cost per 1,000<small>calls with a cost</small>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const engine = engines.find((entry) => entry.id === row.engineId);
            const failed = failedCalls(row);
            const latency = percentiles(row.latencyMs, 'no successful call');
            return (
              <tr key={row.engineId}>
                <td className="l pin">
                  <EngineName
                    id={row.engineId}
                    label={engine?.label}
                    model={engine?.model}
                    under
                  />
                </td>
                <td>{count(row.calls)}</td>
                <RateCell rate={row.okRate} bar="under" why="no calls" />
                <td>
                  {failed > 0 ? (
                    <Link
                      href={withQuery('/responses', {
                        ...range,
                        status: 'failed',
                        engineId: row.engineId,
                      })}
                    >
                      {count(failed)}
                    </Link>
                  ) : (
                    count(failed)
                  )}
                </td>
                <MeanCell
                  mean={row.attemptsPerCall}
                  digits={2}
                  why="no calls"
                />
                <RateCell rate={row.retryRate} why="no calls" />
                <ValueCell view={{ ...latency, value: latency.p50 }} />
                <ValueCell view={{ ...latency, value: latency.p95 }} />
                <MeanCell
                  mean={row.costPer1000CallsUsd}
                  format={usd}
                  why="no call with a cost"
                />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
