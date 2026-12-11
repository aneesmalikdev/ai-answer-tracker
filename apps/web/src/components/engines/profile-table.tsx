import type { EngineProfile, EngineRef } from '@tracker/core';
import { Fragment, type ReactNode } from 'react';
import { MeanCell, RateCell, ValueCell } from '@/components/cells';
import { Logo } from '@/components/logo';
import { ENGINES } from '@/lib/engines';
import { THIN, count } from '@/lib/format';

/** One line of the profile: what is measured, and its cell for an engine. */
interface ProfileRow {
  label: string;
  note: string;
  cell: (profile: EngineProfile) => ReactNode;
}

// A mean's sample is the engine's answers, printed once in the first row. A
// mean on a thin sample, or on something else, prints its own.
const sampleOf = (n: number, profile: EngineProfile) =>
  n === profile.answers && n >= THIN ? '' : undefined;

const ROWS: ProfileRow[] = [
  {
    label: 'Answers',
    note: 'successful calls, parsed',
    cell: (p) => (
      <ValueCell
        view={{
          value: count(p.answers),
          sample: p.answers > 0 && p.answers < THIN ? 'thin sample' : '',
          className: p.answers > 0 && p.answers < THIN ? 'thin' : '',
        }}
      />
    ),
  },
  {
    label: 'Tracked brands per answer',
    note: 'mean',
    cell: (p) => (
      <MeanCell
        mean={p.brandsPerAnswer}
        sample={sampleOf(p.brandsPerAnswer.n, p)}
        why="no answers"
      />
    ),
  },
  {
    label: 'Sources per answer',
    note: 'mean; not like for like, see note',
    cell: (p) => (
      <MeanCell
        mean={p.citationsPerAnswer}
        sample={sampleOf(p.citationsPerAnswer.n, p)}
        why="no answers"
      />
    ),
  },
  {
    label: 'Answers with sources',
    note: 'share of the engine’s answers',
    cell: (p) => <RateCell rate={p.citedAnswerRate} why="no answers" />,
  },
  {
    label: 'Citations on tracked brands’ own sites',
    note: 'share of the engine’s citations',
    cell: (p) => <RateCell rate={p.ownSiteCitationRate} why="no citations" />,
  },
  {
    label: 'Answer length',
    note: 'mean, characters',
    cell: (p) => (
      <MeanCell
        mean={p.answerLength}
        format={(value) => count(Math.round(value))}
        sample={sampleOf(p.answerLength.n, p)}
        why="no answers"
      />
    ),
  },
  {
    label: 'Web searches per answer',
    note: 'mean',
    cell: (p) => (
      <MeanCell
        mean={p.searchCalls}
        sample={sampleOf(p.searchCalls.n, p)}
        why={p.answers > 0 ? 'no count reported' : 'no answers'}
      />
    ),
  },
];

/**
 * What each engine's answers look like: one column per engine, headed by its
 * full label and model id, and one row per measure.
 */
export function ProfileTable({
  engines,
  profiles,
}: {
  engines: EngineRef[];
  /** One per engine, in the order of `engines`. */
  profiles: EngineProfile[];
}) {
  return (
    <div className="tw">
      <table className="t">
        <thead>
          <tr>
            <th scope="col" className="l pin">
              Profile
            </th>
            {engines.map((engine) => (
              <th key={engine.id} scope="col">
                <Logo
                  name={ENGINES[engine.id].name}
                  domain={ENGINES[engine.id].domain}
                  engine={engine.id}
                />
                {ENGINES[engine.id].name}
                <small
                  style={{
                    whiteSpace: 'normal',
                    maxWidth: 170,
                    marginLeft: 'auto',
                  }}
                >
                  {engine.label}
                </small>
                <small className="mono">{engine.model}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row.label}>
              <td
                className="l pin"
                style={{ whiteSpace: 'normal', minWidth: 150 }}
              >
                {row.label}
                <span className="n">{row.note}</span>
              </td>
              {engines.map((engine) => {
                const profile = profiles.find((p) => p.engineId === engine.id);
                return profile ? (
                  <Fragment key={engine.id}>{row.cell(profile)}</Fragment>
                ) : (
                  <td key={engine.id} className="nd">
                    <span className="num">–</span>
                    <span className="n">no data</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
