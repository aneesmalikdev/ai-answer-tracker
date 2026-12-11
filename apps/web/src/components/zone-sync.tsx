'use client';

// Tells the server the reader's time zone. It keeps the browser's zone in a
// cookie and, when the page was drawn in another zone, asks the server to draw
// it again. That happens on the first visit, and after the reader moves.

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { toZone, zoneCookie } from '@/lib/zone';

/** `zone`: the zone the cookie of this request named, or null for none. */
export function ZoneSync({ zone }: { zone: string | null }) {
  const router = useRouter();
  useEffect(() => {
    const browser = toZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (browser === null || browser === zone) return;
    document.cookie = zoneCookie(browser);
    router.refresh();
  }, [zone, router]);
  return null;
}
