import type { Metadata } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans } from 'next/font/google';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { SiteHeader } from '@/components/site-header';
import { ZoneSync } from '@/components/zone-sync';
import { SITE_NAME } from '@/lib/site';
import { THEME_COOKIE, toTheme } from '@/lib/theme';
import { ZONE_COOKIE, toZone } from '@/lib/zone';
import './globals.css';
import './design.css';

// `next build` downloads both families and serves them from this site, so a
// visitor's browser asks the font service for nothing. design.css reads the
// two variables in its --font-sans and --font-mono stacks.
const plexSans = IBM_Plex_Sans({
  weight: ['400', '500', '600', '700'],
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-plex-sans',
});
const plexMono = IBM_Plex_Mono({
  weight: ['400', '500', '600'],
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-plex-mono',
});

export const metadata: Metadata = {
  title: { default: SITE_NAME, template: `%s · ${SITE_NAME}` },
  description:
    'Which brands four AI engines name when asked the same buyer questions, measured from stored answers.',
};

/**
 * The header and the page under it. Each page renders its own <main> and
 * footer through PageShell, because the footer states what that page loaded.
 */
export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  // The theme the reader chose with the switch in the header. Without the
  // cookie there is no attribute, and design.css follows the system setting.
  const cookieStore = await cookies();
  const theme = toTheme(cookieStore.get(THEME_COOKIE)?.value);
  const zone = toZone(cookieStore.get(ZONE_COOKIE)?.value);
  return (
    <html
      lang="en"
      className={`${plexSans.variable} ${plexMono.variable}`}
      data-theme={theme}
    >
      {/* Browser extensions add attributes to <body> before React starts. */}
      <body className="aat" suppressHydrationWarning>
        <a className="skip" href="#main">
          Skip to the content
        </a>
        <SiteHeader />
        {children}
        <ZoneSync zone={zone} />
      </body>
    </html>
  );
}
