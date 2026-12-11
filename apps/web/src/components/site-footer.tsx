import Link from 'next/link';
import { Wordmark } from '@/components/wordmark';
import { dateTime, day } from '@/lib/format';
import { AuthorLinks } from '@/components/author-links';
import { AUTHOR_NAME, REPOSITORY_URL } from '@/lib/site';
import { DEFAULT_ZONE, zoneSentence } from '@/lib/zone';

/** The first and last day with answers, as every metrics response states it. */
export interface DataRange {
  firstDay: string | null;
  lastDay: string | null;
}

/**
 * The band under every page. `range` and `computedAt` come from the page,
 * because only the page knows which numbers it shows: pass `range` and
 * `generatedAt` of a metrics response, and the reader's `zone`. A page
 * without numbers leaves them out. Rendered by the error page too, which runs
 * in the browser, so it reads no cookie itself.
 */
export function SiteFooter({
  range,
  computedAt,
  zone = DEFAULT_ZONE,
}: {
  range?: DataRange | null;
  computedAt?: string | null;
  zone?: string | undefined;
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
              ? `Numbers computed ${dateTime(computedAt, zone)}; they can be up to five minutes old. `
              : null}
            {zoneSentence(zone)}
          </p>
        ) : null}
        <div style={{ alignSelf: 'end' }}>
          <p style={{ margin: '0 0 8px' }}>
            Built by {AUTHOR_NAME}: <AuthorLinks />
          </p>
          <p
            style={{
              margin: 0,
              display: 'flex',
              flexWrap: 'wrap',
              gap: '8px 18px',
            }}
          >
            <Link href="/about">Method and limits</Link>
            {REPOSITORY_URL ? <a href={REPOSITORY_URL}>Source code</a> : null}
          </p>
        </div>
      </div>
    </footer>
  );
}
