import type { EngineId } from '@tracker/core';
import type { CSSProperties, ReactNode } from 'react';
import { Logo } from '@/components/logo';
import { ENGINES } from '@/lib/engines';
import { THIN, count } from '@/lib/format';
import { cx } from '@/lib/utils';

/**
 * An engine: its logo with the ring in its colour, and a name.
 *
 * - `<EngineName id="openai" />`: the short name, "OpenAI".
 * - with `label` (and `model`): the full label from the API in place of the
 *   short name, then the model id in small monospace.
 * - with `label` and `under`: the short name, and the label (and model) on a
 *   second line that a narrow screen hides. For the first column of a table.
 */
export function EngineName({
  id,
  label,
  model,
  under = false,
}: {
  id: EngineId;
  label?: string;
  model?: string;
  under?: boolean;
}) {
  const engine = ENGINES[id];
  const logo = <Logo name={engine.name} domain={engine.domain} engine={id} />;
  if (!label) {
    return (
      <>
        {logo}
        {engine.name}
      </>
    );
  }
  if (under) {
    return (
      <>
        {logo}
        {engine.name}
        <span className="n hs" style={{ marginLeft: 27 }}>
          {model ? `${label} · ${model}` : label}
        </span>
      </>
    );
  }
  return (
    <>
      <span>
        {logo}
        {label}
      </span>
      {model ? (
        <>
          {' '}
          <span className="mono cap">{model}</span>
        </>
      ) : null}
    </>
  );
}

/**
 * The heading of an engine's column: logo, short name, and under it the
 * engine's sample. The cell is underlined in the engine's colour, and marked
 * as thin when the engine has fewer than 30 answers.
 */
export function EngineHeader({
  id,
  answers,
  sub,
  logo = true,
  className,
  style,
}: {
  id: EngineId;
  /** The engine's answers: the sample every cell of the column shares. */
  answers?: number;
  /** The second line, in place of "<answers> answers". */
  sub?: ReactNode;
  logo?: boolean;
  /** Added to the <th>: "l" aligns it left. */
  className?: string;
  style?: CSSProperties;
}) {
  const engine = ENGINES[id];
  const thin = answers !== undefined && answers < THIN;
  const line =
    sub ?? (answers !== undefined ? `${count(answers)} answers` : null);
  return (
    <th
      scope="col"
      className={cx('eh', engine.className, thin && 'thin', className)}
      style={style}
    >
      {logo ? (
        <Logo name={engine.name} domain={engine.domain} engine={id} />
      ) : null}
      {engine.name}
      {line ? (
        <small>
          {line}
          {thin ? ' thin' : null}
        </small>
      ) : null}
    </th>
  );
}
