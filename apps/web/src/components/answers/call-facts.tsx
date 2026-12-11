import type { CallAttempt } from '@tracker/core';
import { Badge } from '@/components/badge';
import { Fact } from '@/components/stat-tile';
import { outcomeLabel, type FactView } from '@/lib/answers';
import { NONE, seconds, timeWithSeconds } from '@/lib/format';

/** The facts of a call as a grid of small tiles. */
export function CallFacts({ facts }: { facts: FactView[] }) {
  return (
    <dl
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))',
        gap: 10,
        margin: '14px 0 0',
        fontSize: 13.5,
      }}
    >
      {facts.map((fact) => (
        <Fact key={fact.label} label={fact.label} why={fact.why}>
          {fact.value}
        </Fact>
      ))}
    </dl>
  );
}

/** Every try at calling the engine, in order, started in the reader's `zone`. */
export function TriesTable({
  attempts,
  zone,
}: {
  attempts: CallAttempt[];
  zone: string;
}) {
  return (
    <div className="tw">
      <table className="t" style={{ maxWidth: 720 }}>
        <thead>
          <tr>
            <th scope="col">Try</th>
            <th scope="col" className="l">
              Outcome
            </th>
            <th scope="col">HTTP status</th>
            <th scope="col">Started</th>
            <th scope="col">Duration</th>
          </tr>
        </thead>
        <tbody>
          {attempts.map((attempt) => (
            <tr key={attempt.attemptNo}>
              <td>{attempt.attemptNo}</td>
              <td className="l">
                <Badge kind={attempt.outcome === 'ok' ? 'ok' : 'failed'}>
                  {outcomeLabel(attempt.outcome)}
                </Badge>
                {attempt.errorCode ? (
                  <span className="n" style={{ marginTop: 4 }}>
                    {attempt.errorCode}
                  </span>
                ) : null}
              </td>
              <td className={attempt.httpStatus === null ? 'mono nd' : 'mono'}>
                {attempt.httpStatus ?? <span className="num">{NONE}</span>}
                {attempt.httpStatus === null ? (
                  <span className="n">not recorded</span>
                ) : null}
              </td>
              <td className="mono">
                {timeWithSeconds(attempt.startedAt, zone)}
              </td>
              <td className={attempt.latencyMs === null ? 'nd' : undefined}>
                {attempt.latencyMs === null ? (
                  <>
                    <span className="num">{NONE}</span>
                    <span className="n">not recorded</span>
                  </>
                ) : (
                  seconds(attempt.latencyMs)
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
