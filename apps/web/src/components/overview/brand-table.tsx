import type { EngineId } from '@tracker/core';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AutoAddedBadge } from '@/components/badge';
import { BrandName } from '@/components/brand-name';
import { MeanCell, RateCell } from '@/components/cells';
import { EngineHeatCell } from '@/components/heat-cell';
import { Logo } from '@/components/logo';
import { ENGINES } from '@/lib/engines';
import { THIN, count } from '@/lib/format';
import {
  ariaSort,
  thinEnginesNote,
  type BrandRow,
  type Sort,
  type SortColumn,
} from '@/lib/overview';
import { cx } from '@/lib/utils';

/**
 * A column heading that orders the table: a link that holds the order in the
 * address, so it needs no script. An arrow and `aria-sort` show the order.
 */
function SortHeader({
  column,
  sort,
  href,
  className,
  sample,
  children,
}: {
  column: SortColumn;
  sort: Sort;
  href: string;
  /** For the <th>: "l pin", or the classes of an engine's column. */
  className?: string;
  /** The second line: the sample the column shares. */
  sample?: ReactNode;
  children: ReactNode;
}) {
  const order = ariaSort(sort, column);
  return (
    <th scope="col" aria-sort={order} className={className}>
      {/* design.css styles a <button> here; the utilities give a link the same look. */}
      <Link
        href={href}
        scroll={false}
        className="inline-block text-inherit no-underline hover:text-foreground"
      >
        {children}
        {order === 'ascending' ? ' ↑' : order === 'descending' ? ' ↓' : null}
        {sample ? <small>{sample}</small> : null}
      </Link>
    </th>
  );
}

/**
 * Every tracked brand with its six numbers and its mention rate per engine.
 * `rows` come in the order to show; the number before a name is the brand's
 * place by mention rate and does not change with the order.
 */
export function BrandTable({
  rows,
  sort,
  engines,
  sortHref,
  brandHref,
  answersHref,
}: {
  rows: BrandRow[];
  sort: Sort;
  /** The engines in the API's order, each with its answers. */
  engines: { id: EngineId; answers: number }[];
  /** The address that orders the table by a column. */
  sortHref: (column: SortColumn) => string;
  brandHref: (brandId: number) => string;
  /** The answers that name a brand, of all engines or of one. */
  answersHref: (brandId: number, engineId?: EngineId) => string;
}) {
  // Every brand shares these three samples, so the headings state them.
  const shared = rows[0]?.overall;
  const thinNote = thinEnginesNote(
    engines.map((engine) => ({
      name: ENGINES[engine.id].name,
      answers: engine.answers,
    })),
  );
  const heading = (column: SortColumn) => ({
    column,
    sort,
    href: sortHref(column),
  });

  return (
    <>
      <div className="tw">
        <table className="t one">
          <thead>
            <tr>
              <SortHeader {...heading('brand')} className="l pin">
                Brand
              </SortHeader>
              <SortHeader
                {...heading('mention')}
                sample={`of ${count(shared?.mentionRate.n ?? 0)} answers`}
              >
                Mention rate
              </SortHeader>
              <SortHeader {...heading('position')} sample="over its mentions">
                Average position
              </SortHeader>
              <SortHeader
                {...heading('first')}
                sample={`of ${count(shared?.firstPlaceShare.n ?? 0)} answers naming a brand`}
              >
                Named first
              </SortHeader>
              <SortHeader
                {...heading('voice')}
                sample={`of ${count(shared?.shareOfVoice.n ?? 0)} mentions`}
              >
                Share of voice
              </SortHeader>
              <SortHeader {...heading('top3')} sample="of its mentions">
                In the top three
              </SortHeader>
              <SortHeader {...heading('cited')} sample="of its mentions">
                Own site cited
              </SortHeader>
              {engines.map((engine) => {
                const thin = engine.answers < THIN;
                return (
                  <SortHeader
                    key={engine.id}
                    {...heading(engine.id)}
                    className={cx(
                      'eh',
                      ENGINES[engine.id].className,
                      thin && 'thin',
                    )}
                    sample={`${count(engine.answers)} answers${thin ? ' thin' : ''}`}
                  >
                    <Logo
                      name={ENGINES[engine.id].name}
                      domain={ENGINES[engine.id].domain}
                      engine={engine.id}
                    />
                    {ENGINES[engine.id].name}
                  </SortHeader>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.brandId}>
                <td className="l pin">
                  <span
                    className="mono cap"
                    style={{ display: 'inline-block', width: 22 }}
                  >
                    {row.place}
                  </span>
                  <BrandName
                    id={row.brandId}
                    name={row.name}
                    domain={row.domain}
                    auto={row.auto}
                    href={brandHref(row.brandId)}
                  />
                </td>
                <RateCell
                  rate={row.overall.mentionRate}
                  shared
                  bar="track"
                  href={answersHref(row.brandId)}
                />
                <MeanCell
                  mean={row.overall.averagePosition}
                  digits={2}
                  why="no mentions"
                />
                <RateCell rate={row.overall.firstPlaceShare} shared />
                <RateCell rate={row.overall.shareOfVoice} shared />
                <RateCell rate={row.overall.topThreeRate} why="no mentions" />
                {row.domain ? (
                  <RateCell rate={row.overall.citedRate} why="no mentions" />
                ) : (
                  <RateCell rate={null} why="no site known" />
                )}
                {row.byEngine.map((entry) => (
                  <EngineHeatCell
                    key={entry.engineId}
                    rate={entry.mentionRate}
                    engineId={entry.engineId}
                    href={answersHref(row.brandId, entry.engineId)}
                  />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="cap" style={{ margin: '10px 0 0', maxWidth: '80ch' }}>
        A dash (–) means nothing was measured, and the reason is printed beside
        it; 0% means the brand was looked for and not named. ◌ marks a value
        that rests on fewer than {THIN} answers.
        {thinNote ? ` ${thinNote}` : null}
        {rows.some((row) => row.auto) ? (
          <>
            {' '}
            <AutoAddedBadge /> marks a brand the daily rule added to the list,
            not a person; it says nothing about the brand.
          </>
        ) : null}
      </p>
    </>
  );
}
