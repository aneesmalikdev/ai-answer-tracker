import type { CSSProperties, ReactNode } from 'react';
import { SiteFooter } from '@/components/site-footer';

/** What every page returns: its content in <main>, then the footer. */
export function PageShell({
  children,
  style,
}: {
  children: ReactNode;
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
      <SiteFooter />
    </>
  );
}
