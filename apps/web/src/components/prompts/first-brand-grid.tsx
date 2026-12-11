// The grid of one prompt: runs down, engines across, and in each cell the
// first tracked brand that answer named. Up to five brands carry a tint and a
// small mark that hold inside this grid only; the name is always printed.

import type { BrandListItem, EngineRef, ResponseSummary } from '@tracker/core';
import Link from 'next/link';
import { Logo } from '@/components/logo';
import { ENGINES } from '@/lib/engines';
import { count, day, time } from '@/lib/format';
import { EMPTY_CELLS, cellKind, tintOf, type GridDay } from '@/lib/prompts';
import { cx } from '@/lib/utils';
import { zoneLabel } from '@/lib/zone';

/** The first brands in the order of their tints, with how often each led. */
export type FirstBrandOrder = { brandId: number; times: number }[];

/** The brands named first, as a row of keys to the tints, with their counts. */
export function FirstBrandKeys({
  order,
  brands,
}: {
  order: FirstBrandOrder;
  brands: Map<number, BrandListItem>;
}) {
  return (
    <p
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 6,
        margin: '0 0 14px',
        fontSize: 13,
      }}
    >
      {order.map((item) => {
        const brand = brands.get(item.brandId);
        const tint = tintOf(order, item.brandId);
        return (
          <span key={item.brandId} className={cx('gk', tint > 0 && `g${tint}`)}>
            <Logo name={brand?.name ?? '?'} domain={brand?.domain} />
            {brand?.name ?? `Brand ${item.brandId}`}{' '}
            <span className="mono" style={{ marginLeft: 6 }}>
              {count(item.times)}
            </span>
          </span>
        );
      })}
    </p>
  );
}

/** One call: its first brand, or which of the five reasons there is none. */
function GridCell({
  answer,
  order,
  brands,
}: {
  answer: ResponseSummary;
  order: FirstBrandOrder;
  brands: Map<number, BrandListItem>;
}) {
  const kind = cellKind(answer);
  const href = `/responses/${answer.id}`;
  if (kind === 'brand' && answer.firstBrand) {
    const { id, name } = answer.firstBrand;
    const tint = tintOf(order, id);
    return (
      <Link className={cx('gc', tint > 0 && `g${tint}`)} href={href}>
        <Logo name={name} domain={brands.get(id)?.domain} />
        {name}
      </Link>
    );
  }
  const empty = EMPTY_CELLS.find((item) => item.kind === kind);
  if (!empty) return null;
  return (
    <Link className={empty.className} href={href}>
      <b>{empty.mark}</b>
      {empty.label}
    </Link>
  );
}

export function FirstBrandGrid({
  engines,
  days,
  order,
  brands,
  showSample,
  zone,
}: {
  engines: EngineRef[];
  /** From `gridDays()`: the newest day first. */
  days: GridDay[];
  order: FirstBrandOrder;
  brands: Map<number, BrandListItem>;
  /** The question is asked more than once per run: name the sample. */
  showSample: boolean;
  /** The reader's time zone, which `gridDays()` counted the days in. */
  zone: string;
}) {
  return (
    <div className="tw">
      <table className="t" style={{ maxWidth: 860 }}>
        <thead>
          <tr>
            <th scope="col" className="l pin">
              Run<small>{zoneLabel(zone)}, newest first</small>
            </th>
            {engines.map((engine) => (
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
        {days.map((group) => (
          <tbody key={group.day}>
            <tr>
              <th
                scope="rowgroup"
                colSpan={engines.length + 1}
                className="l"
                style={{
                  borderBottom: '1px solid var(--border)',
                  paddingTop: 14,
                  color: 'var(--foreground)',
                  fontWeight: 650,
                }}
              >
                {day(group.day)}
              </th>
            </tr>
            {group.runs.map((run) => (
              <tr key={run.key}>
                <td className="l pin mono" style={{ verticalAlign: 'middle' }}>
                  {time(run.slot, zone)}
                  {showSample ? (
                    <span className="n">sample {run.sampleNo}</span>
                  ) : null}
                </td>
                {engines.map((engine) => {
                  const answer = run.cells[engine.id];
                  return (
                    <td key={engine.id} className="l" style={{ padding: 3 }}>
                      {answer ? (
                        <GridCell
                          answer={answer}
                          order={order}
                          brands={brands}
                        />
                      ) : (
                        <span className="gc cap">– not asked</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** The five meanings of a cell without a brand, each drawn as in the grid. */
export function EmptyCellKey() {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))',
        gap: '12px 20px',
      }}
    >
      {EMPTY_CELLS.map((item) => (
        <div key={item.kind}>
          <span className={item.className} style={{ display: 'inline-flex' }}>
            <b>{item.mark}</b>
            {item.label}
          </span>
          <p className="cap" style={{ margin: '6px 0 0' }}>
            {item.meaning}
          </p>
        </div>
      ))}
    </div>
  );
}
