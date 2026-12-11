'use client';

// The two parts of the header that depend on the address: which page link is
// the current one, and the date range. The theme switch sits beside them. A
// layout is not rendered again when the reader moves between pages, so only
// the browser knows both.

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ThemeToggle } from '@/components/theme-toggle';
import { isActive, NAV_LINKS } from '@/lib/nav';
import { coverageLabel, rangeLabel, rangeLinks, rangeQuery } from '@/lib/range';

/**
 * `search` is the query string of the address, without the question mark.
 * `days` are the days with answers; null when the API did not answer, and
 * then the label is the range in the address alone. `today` is today in the
 * reader's zone, from the server, so the page and the links agree on it.
 */
export function HeaderLinks({
  search,
  days,
  today,
}: {
  search: string;
  days: readonly string[] | null;
  today: string;
}) {
  const pathname = usePathname();
  // A page link keeps the range, so it holds while the reader moves around.
  const range = rangeQuery(search);
  const label = days ? coverageLabel(days, search) : rangeLabel(search);
  return (
    <>
      <nav className="hnav" aria-label="Pages">
        {NAV_LINKS.map((link) => {
          const on = isActive(link, pathname);
          return (
            <Link
              key={link.href}
              className={on ? 'nv on' : 'nv'}
              href={link.href + range}
              aria-current={on ? 'page' : undefined}
            >
              {link.label}
            </Link>
          );
        })}
      </nav>
      <div className="hrg">
        {label ? <span>{label}</span> : null}
        <div className="seg" role="group" aria-label="Date range">
          {rangeLinks(pathname, search, today).map((link) => (
            <Link
              key={link.label}
              className={link.on ? 'on' : undefined}
              href={link.href}
              aria-current={link.on ? 'true' : undefined}
              scroll={false}
            >
              {link.label}
            </Link>
          ))}
        </div>
        <ThemeToggle />
      </div>
    </>
  );
}

/** Reads the query string. It must sit inside a Suspense boundary. */
export function HeaderLinksFromAddress({
  days,
  today,
}: {
  days: readonly string[] | null;
  today: string;
}) {
  return (
    <HeaderLinks
      search={useSearchParams().toString()}
      days={days}
      today={today}
    />
  );
}
