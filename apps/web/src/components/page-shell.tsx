import type { CSSProperties, ReactNode } from 'react';
import { SiteFooter, type DataRange } from '@/components/site-footer';

/**
 * What every page returns: its content in <main>, then the footer. The page
 * hands the footer the days its numbers cover and when they were computed;
 * the layout cannot, because it does not know what the page loaded.
 */
export function PageShell({
  children,
  range,
  computedAt,
  zone,
  style,
}: {
  children: ReactNode;
  /** `range` of a metrics response. Leave it out on a page without numbers. */
  range?: DataRange | null;
  /** `generatedAt` of a metrics response. */
  computedAt?: string | null;
  /** The reader's time zone, which the days and times are in: lib/zone. */
  zone?: string;
  style?: CSSProperties;
}) {
  return (
    <>
      <main
        id="main"
        className="wrap"
        style={{ paddingBottom: 72, minHeight: '60vh', ...style }}
      >
        {children}
      </main>
      <SiteFooter range={range} computedAt={computedAt} zone={zone} />
    </>
  );
}
