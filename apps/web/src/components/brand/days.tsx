import type { BrandDetailResponse, EngineId, EngineRef } from '@tracker/core';
import { RateCell } from '@/components/cells';
import { EmptyState } from '@/components/empty-state';
import { LineChart, Swatch } from '@/components/line-chart';
import { ENGINES } from '@/lib/engines';
import { dayShort } from '@/lib/format';
import { dayChart } from '@/lib/overview';

/** With more days than this the table under the chart takes the full width. */
const NARROW_TABLE_DAYS = 4;

/**
 * The brand's mention rate per day: all engines together as the heavy line,
 * and one line per engine. An engine with no answers on a day has no point
 * there, so its line has a gap and not a zero.
 */
export function BrandDays({
  byDay,
  engines,
  full,
  today,
  dayHref,
  answersHref,
}: {
  byDay: BrandDetailResponse['byDay'];
  engines: EngineRef[];
  /** The answers of a full day. */
  full: number;
  /** Today's date in the reader's zone: only that day can be in progress. */
  today: string;
  /** Every answer of one day. */
  dayHref: (day: string) => string;
  /** The answers of one day that name the brand, of all engines or of one. */
  answersHref: (day: string, engineId?: EngineId) => string;
}) {
  if (byDay.length === 0) {
    return (
      <EmptyState title="No answers in this date range.">
        The chart draws one point per day that has answers.
      </EmptyState>
    );
  }

  const ofEngine = (entry: (typeof byDay)[number], id: EngineId) =>
    entry.byEngine.find((item) => item.engineId === id)?.mentionRate;
  const chart = dayChart(
    [
      {
        name: 'All engines',
        color: '0',
        highlighted: true,
        values: byDay.map((entry) => entry.mentionRate),
      },
      ...engines.map((engine) => ({
        name: ENGINES[engine.id].name,
        color: engine.id,
        highlighted: true,
        values: byDay.map((entry) => ofEngine(entry, engine.id)),
      })),
    ],
    byDay.map((entry) => ({
      day: entry.day,
      answers: entry.answers,
      href: dayHref(entry.day),
    })),
    full,
    today,
  );

  return (
    <LineChart
      chart={chart}
      label="Line chart of the brand's mention rate per day, overall and per engine. The table below holds the same numbers."
    >
      <table
        className="t"
        style={
          byDay.length <= NARROW_TABLE_DAYS ? { maxWidth: 640 } : undefined
        }
      >
        <thead>
          <tr>
            <th scope="col" className="l">
              Series
            </th>
            {byDay.map((entry) => (
              <th key={entry.day} scope="col">
                {dayShort(entry.day)}
                <small>named in / answers</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="l">
              <Swatch color="0" />
              All engines
            </td>
            {byDay.map((entry) => (
              <RateCell
                key={entry.day}
                rate={entry.mentionRate}
                href={answersHref(entry.day)}
              />
            ))}
          </tr>
          {engines.map((engine) => (
            <tr key={engine.id}>
              <td className="l">
                <Swatch color={engine.id} />
                {ENGINES[engine.id].name}
              </td>
              {byDay.map((entry) => (
                <RateCell
                  key={entry.day}
                  rate={ofEngine(entry, engine.id)}
                  why="no answers that day"
                  href={answersHref(entry.day, engine.id)}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </LineChart>
  );
}
