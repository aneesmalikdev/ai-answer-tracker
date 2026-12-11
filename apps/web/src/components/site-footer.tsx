import Link from 'next/link';
import { Wordmark } from '@/components/wordmark';
import { dateTime, day } from '@/lib/format';
import { REPOSITORY_URL } from '@/lib/site';

/** The first and last day with answers, as every metrics response states it. */
export interface DataRange {
  firstDay: string | null;
  lastDay: string | null;
}

/**
 * The band under every page. `range` and `computedAt` come from the page,
 * because only the page knows which numbers it shows: pass `range` and
 * `generatedAt` of a metrics response. A page without numbers leaves both out.
 */
export function SiteFooter({
  range,
  computedAt,
}: {
  range?: DataRange | null;
  computedAt?: string | null;
}) {
  return (
    <footer className="ft">
      <div
        className="wrap"
        style={{
          paddingTop: 26,
          paddingBottom: 36,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))',
          gap: '14px 40px',
        }}
      >
        <div>
          <Wordmark style={{ padding: '0 0 10px' }} />
          <p style={{ margin: 0 }}>
            <b>An independent, open-source project.</b> It is not affiliated
            with, endorsed by, or paid by any company shown here.
          </p>
        </div>
        {range || computedAt ? (
          <p style={{ margin: 0, alignSelf: 'end' }}>
            {range ? (
              <>
                {range.firstDay && range.lastDay
                  ? `Data from ${day(range.firstDay)} to ${day(range.lastDay)}.`
                  : 'No answers in this date range.'}
                <br />
              </>
            ) : null}
            {computedAt
              ? `Numbers computed ${dateTime(computedAt)}; they can be up to five minutes old. `
              : null}
            All times are UTC.
          </p>
        ) : null}
        <p
          style={{
            margin: 0,
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px 18px',
            alignSelf: 'end',
          }}
        >
          <Link href="/about">Method and limits</Link>
          {REPOSITORY_URL ? <a href={REPOSITORY_URL}>Source code</a> : null}
        </p>
      </div>
    </footer>
  );
}
