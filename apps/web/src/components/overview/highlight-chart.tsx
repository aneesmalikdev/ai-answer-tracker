import Link from 'next/link';
import { BrandName } from '@/components/brand-name';
import { RateCell } from '@/components/cells';
import { LineChart, Swatch } from '@/components/line-chart';
import { Logo } from '@/components/logo';
import { dayShort } from '@/lib/format';
import type { LineChartView } from '@/lib/line-chart';
import { MAX_HIGHLIGHTED, type BrandRow } from '@/lib/overview';

/** With more days than this the table under the chart takes the full width. */
const NARROW_TABLE_DAYS = 4;

/**
 * Mention rate per day. The reader chooses which brands are highlighted, at
 * most five: each chip is a link that adds or removes one brand in the
 * address. The table under the chart holds the numbers of the highlighted
 * lines, each with the swatch of its line.
 */
export function HighlightChart({
  rows,
  chosen,
  chart,
  days,
  open,
  toggleHref,
  brandHref,
  dayHref,
}: {
  /** Every brand, the most named first. */
  rows: BrandRow[];
  /** The highlighted brand ids, in the order of their colours. */
  chosen: number[];
  chart: LineChartView;
  days: { day: string; answers: number }[];
  /** Show the other brands unfolded: the reader is choosing. */
  open: boolean;
  /** The address with a brand added or removed. Null when five are chosen. */
  toggleHref: (brandId: number) => string | null;
  brandHref: (brandId: number) => string;
  /** The answers of one day that name a brand. */
  dayHref: (brandId: number, day: string) => string;
}) {
  const on = rows.filter((row) => chosen.includes(row.brandId));
  const off = rows.filter((row) => !chosen.includes(row.brandId));
  const byId = new Map(rows.map((row) => [row.brandId, row]));

  return (
    <>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 6,
          alignItems: 'center',
        }}
        role="group"
        aria-label="Highlighted brands"
      >
        {on.map((row) => (
          <Link
            key={row.brandId}
            className="chip on"
            href={toggleHref(row.brandId) ?? '#per-day'}
            scroll={false}
            aria-label={`${row.name}: highlighted, remove`}
          >
            <Logo name={row.name} domain={row.domain} />
            {row.name}{' '}
            <span aria-hidden="true" style={{ marginLeft: 6 }}>
              ×
            </span>
          </Link>
        ))}
        <span className="cap mono">
          {chosen.length} of {MAX_HIGHLIGHTED} highlighted
        </span>
      </div>
      {off.length > 0 ? (
        <details style={{ marginTop: 8 }} open={open}>
          <summary
            style={{ cursor: 'pointer', fontSize: 13, color: 'var(--link)' }}
          >
            Highlight other brands ({off.length})
          </summary>
          <div
            style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}
            role="group"
            aria-label="Other brands"
          >
            {off.map((row) => {
              const href = toggleHref(row.brandId);
              const content = (
                <>
                  <Logo name={row.name} domain={row.domain} />
                  {row.name}
                </>
              );
              return href ? (
                <Link
                  key={row.brandId}
                  className="chip"
                  href={href}
                  scroll={false}
                  aria-label={`${row.name}: highlight`}
                >
                  {content}
                </Link>
              ) : (
                <span
                  key={row.brandId}
                  className="chip"
                  style={{ cursor: 'default' }}
                  title="Remove a highlighted brand first"
                >
                  {content}
                </span>
              );
            })}
          </div>
          <p className="cap" style={{ margin: '6px 0 0' }}>
            Remove one first when five are highlighted. Brands are in the order
            of mention rate.
          </p>
        </details>
      ) : null}
      <LineChart
        chart={chart}
        label="Line chart of mention rate per day for the highlighted brands. The table below holds the same numbers."
      >
        {chosen.length > 0 ? (
          <table
            className="t"
            style={
              days.length <= NARROW_TABLE_DAYS ? { maxWidth: 640 } : undefined
            }
          >
            <thead>
              <tr>
                <th scope="col" className="l">
                  Highlighted brand
                </th>
                {days.map((entry) => (
                  <th key={entry.day} scope="col">
                    {dayShort(entry.day)}
                    <small>named in / answers that day</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {chosen.map((id, index) => {
                const row = byId.get(id);
                if (!row) return null;
                return (
                  <tr key={id}>
                    <td className="l">
                      <Swatch color={String(index + 1)} />
                      <BrandName
                        id={id}
                        name={row.name}
                        domain={row.domain}
                        href={brandHref(id)}
                      />
                    </td>
                    {row.byDay.map((entry) => (
                      <RateCell
                        key={entry.day}
                        rate={entry.mentionRate}
                        href={dayHref(id, entry.day)}
                      />
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="cap" style={{ margin: 0 }}>
            No brand is highlighted, so every line is grey.
          </p>
        )}
      </LineChart>
    </>
  );
}
