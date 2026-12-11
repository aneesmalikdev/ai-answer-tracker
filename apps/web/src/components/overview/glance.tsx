import type { EngineId } from '@tracker/core';
import { Logo } from '@/components/logo';
import { StatTile } from '@/components/stat-tile';
import { withQuery } from '@/lib/api';
import { ENGINES } from '@/lib/engines';
import { THIN, count, day, dayShort } from '@/lib/format';
import type { DateRange } from '@/lib/params';
import { cx } from '@/lib/utils';

export interface GlanceEngine {
  id: EngineId;
  /** The full label of the API: "OpenAI API, web search on". */
  label: string;
  model: string;
  answers: number;
}

/** The day bars the tile has room for. */
const MAX_DAY_BARS = 30;
/** From this many bars on they share the width and get thinner. */
const WIDE_DAY_BARS = 7;

/**
 * The period at a glance: five tiles, each with a small drawing, and under
 * them one card per engine with its full label, its model, and its answers.
 */
export function Glance({
  answers,
  calls,
  engines,
  days,
  full,
  progress,
  prompts,
  brands,
  range,
}: {
  /** Parsed answers in the range. */
  answers: number;
  /** Finished calls in the range, failed ones included. */
  calls: number;
  engines: GlanceEngine[];
  days: { day: string; answers: number }[];
  /** The answers of a full day. */
  full: number;
  /** The newest day is still being collected. */
  progress: boolean;
  /** The prompts asked in each run. */
  prompts: number;
  /** One entry per tracked brand: whether the daily rule added it. */
  brands: { auto: boolean }[];
  range: DateRange;
}) {
  const first = days[0];
  const last = days[days.length - 1];
  const bars = days.slice(-MAX_DAY_BARS);
  const narrow = bars.length > WIDE_DAY_BARS;
  const added = brands.filter((brand) => brand.auto).length;

  return (
    <>
      <section className="stats" aria-label="The period at a glance">
        <StatTile
          value={count(answers)}
          label="answers"
          sample={`from ${count(calls)} calls, split by engine`}
          href={withQuery('/responses', range)}
          graphic={
            answers > 0 ? (
              <span className="spl">
                {engines.map((engine) => (
                  <i
                    key={engine.id}
                    className={cx('seg2', ENGINES[engine.id].className)}
                    style={{ width: `${(engine.answers / answers) * 100}%` }}
                    title={`${ENGINES[engine.id].name}: ${count(engine.answers)}`}
                  />
                ))}
              </span>
            ) : null
          }
        />
        <StatTile
          value={count(days.length)}
          label="days"
          sample={
            first && last
              ? `${first.day === last.day ? dayShort(first.day) : `${dayShort(first.day)} – ${dayShort(last.day)}`}${progress ? ' · newest in progress' : ''}`
              : 'no answers in this date range'
          }
          graphic={
            bars.length > 0 ? (
              <span
                className="dbs"
                style={
                  narrow ? { gap: 2, width: '100%', maxWidth: 150 } : undefined
                }
              >
                {bars.map((entry, index) => (
                  <span
                    key={entry.day}
                    className={cx(
                      'db',
                      progress && index === bars.length - 1 && 'prog',
                    )}
                    style={
                      narrow
                        ? { width: 'auto', flex: '1 1 0', minWidth: 2 }
                        : undefined
                    }
                    title={`${day(entry.day)}: ${count(entry.answers)} of ${count(full)} answers`}
                  >
                    <i
                      style={{
                        height: `${full > 0 ? Math.min(entry.answers / full, 1) * 100 : 0}%`,
                      }}
                    />
                  </span>
                ))}
              </span>
            ) : null
          }
        />
        <StatTile
          value={count(prompts)}
          label="prompts"
          sample="asked every 6 hours"
          href={withQuery('/prompts', range)}
          graphic={
            <span className="tks">
              {Array.from({ length: prompts }, (_, i) => (
                <i key={i} />
              ))}
            </span>
          }
        />
        <StatTile
          value={count(engines.length)}
          label="engines"
          sample="provider APIs, web search on"
          href={withQuery('/engines', range)}
          graphic={
            <span className="eds">
              {engines.map((engine) => (
                <Logo
                  key={engine.id}
                  name={ENGINES[engine.id].name}
                  domain={ENGINES[engine.id].domain}
                  engine={engine.id}
                />
              ))}
            </span>
          }
        />
        <StatTile
          value={count(brands.length)}
          label="tracked brands"
          sample={
            added > 0
              ? `${count(added)} added automatically (ringed)`
              : 'all added by a person'
          }
          graphic={
            <span className="bds">
              {brands.map((brand, i) => (
                <i key={i} className={brand.auto ? 'bd auto' : 'bd'} />
              ))}
            </span>
          }
        />
      </section>
      <section className="engs" aria-label="The engines">
        {engines.map((engine) => (
          <div
            key={engine.id}
            className={cx('engc', ENGINES[engine.id].className)}
          >
            <Logo
              name={ENGINES[engine.id].name}
              domain={ENGINES[engine.id].domain}
              engine={engine.id}
            />
            <div className="tx">
              <div className="t1">{engine.label}</div>
              <div className="t2">
                {engine.model} · {count(engine.answers)} answers{' '}
                {engine.answers < THIN ? (
                  <span className="th" style={{ whiteSpace: 'nowrap' }}>
                    ◌ thin sample
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        ))}
      </section>
    </>
  );
}
