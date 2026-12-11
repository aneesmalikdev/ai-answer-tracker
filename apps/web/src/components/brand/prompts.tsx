import type { BrandDetailResponse } from '@tracker/core';
import Link from 'next/link';
import { BrandName } from '@/components/brand-name';
import { MeanCell, RateCell } from '@/components/cells';
import { ThinNotice } from '@/components/notice';
import { Section } from '@/components/section';
import { thinPromptsNote } from '@/lib/brand';
import { count } from '@/lib/format';

/**
 * Every prompt, the one whose answers name the brand most often first, with
 * the brand named in the most answers to each prompt.
 */
export function BrandPrompts({
  brandId,
  name,
  prompts,
  brands,
  promptHref,
  brandHref,
}: {
  brandId: number;
  name: string;
  prompts: BrandDetailResponse['prompts'];
  /** The name and site of every brand, for the most named one of a prompt. */
  brands: Map<number, { name: string; domain: string | null }>;
  promptHref: (promptId: number) => string;
  brandHref: (brandId: number) => string;
}) {
  const note = thinPromptsNote(prompts.map((p) => p.mentionRate.n));
  // One notice replaces the mark on every cell.
  const quiet = note !== null;

  return (
    <Section
      title="Its prompts"
      description={`The ${count(prompts.length)} questions, ordered by how often their answers name ${name}, with the brand named in the most answers to each.`}
    >
      {note ? <ThinNotice>{note}</ThinNotice> : null}
      {prompts.length > 0 ? (
        <div className="tw">
          <table className="t">
            <thead>
              <tr>
                <th scope="col" className="l">
                  Prompt
                </th>
                <th scope="col">
                  Mention rate<small>named in / answers</small>
                </th>
                <th scope="col">Average position</th>
                <th scope="col">Times named first</th>
                <th scope="col" className="l">
                  Most named brand of the prompt
                </th>
              </tr>
            </thead>
            <tbody>
              {prompts.map((prompt) => {
                const leader =
                  prompt.leaderBrandId === null
                    ? undefined
                    : brands.get(prompt.leaderBrandId);
                return (
                  <tr key={prompt.promptId}>
                    <td className="l w">
                      <Link href={promptHref(prompt.promptId)}>
                        {prompt.text}
                      </Link>
                    </td>
                    <RateCell rate={prompt.mentionRate} quiet={quiet} />
                    {/* Its sample is the count in the cell before it. */}
                    <MeanCell
                      mean={prompt.averagePosition}
                      digits={1}
                      sample=""
                      why="no mentions"
                      quiet={quiet}
                    />
                    <td>{count(prompt.firstPlace)}</td>
                    {prompt.leaderBrandId !== null && leader ? (
                      <td className="l">
                        <BrandName
                          id={prompt.leaderBrandId}
                          name={leader.name}
                          domain={leader.domain}
                          href={brandHref(prompt.leaderBrandId)}
                        />
                        {prompt.leaderBrandId === brandId ? (
                          <>
                            {' '}
                            <span className="cap">this brand</span>
                          </>
                        ) : null}
                      </td>
                    ) : (
                      <td className="l nd">
                        <span className="num">–</span>
                        <span className="n">no tracked brand named</span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="cap" style={{ margin: 0 }}>
          No prompt has answers in this date range.
        </p>
      )}
    </Section>
  );
}
