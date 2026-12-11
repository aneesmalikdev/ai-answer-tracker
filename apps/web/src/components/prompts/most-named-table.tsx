import type { BrandListItem, PromptsResponse } from '@tracker/core';
import Link from 'next/link';
import { BrandName } from '@/components/brand-name';
import { MeanCell } from '@/components/cells';
import { Logo } from '@/components/logo';
import { withQuery } from '@/lib/api';
import { ENGINES } from '@/lib/engines';
import { THIN, count, rate } from '@/lib/format';
import type { DateRange } from '@/lib/params';

/** Lines the sample up under a name that has a logo before it. */
const UNDER_NAME = { marginLeft: 27 };

/**
 * Per prompt: its answers, the tracked brands per answer, and the brand named
 * in the most answers, over all engines and for each engine alone.
 */
export function MostNamedTable({
  matrix,
  brands,
  numbers,
  range,
  quiet,
}: {
  matrix: PromptsResponse;
  brands: Map<number, BrandListItem>;
  numbers: Map<number, number>;
  range: DateRange;
  /** A notice above says the entries are thin: no mark on each one. */
  quiet: { overall: boolean; perEngine: boolean };
}) {
  const names = new Map(matrix.brands.map((b) => [b.brandId, b.name]));
  const brand = (id: number) => (
    <BrandName
      id={id}
      name={names.get(id) ?? brands.get(id)?.name ?? 'Brand'}
      domain={brands.get(id)?.domain}
      href={withQuery(`/brands/${id}`, range)}
    />
  );
  const thin = (n: number, isQuiet: boolean) =>
    !isQuiet && n > 0 && n < THIN ? 'l thin' : 'l';

  return (
    <div className="tw">
      <table className="t">
        <thead>
          <tr>
            <th scope="col" className="l pin">
              Prompt
            </th>
            <th scope="col">Answers</th>
            <th scope="col">
              Tracked brands per answer<small>mean</small>
            </th>
            <th scope="col" className="l">
              All engines<small>named in / answers</small>
            </th>
            {matrix.engines.map((engine) => (
              <th key={engine.id} scope="col" className="l">
                <Logo
                  name={ENGINES[engine.id].name}
                  domain={ENGINES[engine.id].domain}
                  engine={engine.id}
                />
                {ENGINES[engine.id].name}
                <small
                  className="hs"
                  style={{ whiteSpace: 'normal', maxWidth: 160 }}
                >
                  {engine.label}
                </small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.prompts.map((prompt) => {
            const leader = prompt.leader
              ? rate(prompt.leader.mentionRate)
              : null;
            return (
              <tr key={prompt.promptId}>
                <td className="l w pin">
                  <Link
                    className="clamp"
                    href={withQuery(`/prompts/${prompt.promptId}`, range)}
                  >
                    <span className="mono cap">
                      {numbers.get(prompt.promptId) ?? prompt.promptId}
                    </span>{' '}
                    {prompt.text}
                  </Link>
                </td>
                <td>
                  <Link
                    href={withQuery('/responses', {
                      ...range,
                      promptId: prompt.promptId,
                    })}
                  >
                    {count(prompt.answers)}
                  </Link>
                </td>
                <MeanCell
                  mean={prompt.brandsPerAnswer}
                  sample=""
                  quiet={quiet.overall}
                />
                <td className={thin(prompt.answers, quiet.overall)}>
                  {prompt.leader && leader ? (
                    <>
                      {brand(prompt.leader.brandId)}
                      <span className="n" style={UNDER_NAME}>
                        {leader.value} · {leader.sample}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="cap">– no brand named</span>
                      <span className="n" style={UNDER_NAME}>
                        n {count(prompt.answers)}
                      </span>
                    </>
                  )}
                </td>
                {prompt.byEngine.map((cell) => (
                  <td
                    key={cell.engineId}
                    className={thin(cell.answers, quiet.perEngine)}
                  >
                    {cell.leaderBrandId ? (
                      brand(cell.leaderBrandId)
                    ) : (
                      <span className="cap">
                        {cell.answers ? '– no brand named' : '–'}
                      </span>
                    )}
                    <span className="n" style={UNDER_NAME}>
                      {cell.answers ? `n ${count(cell.answers)}` : 'no answers'}
                    </span>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
