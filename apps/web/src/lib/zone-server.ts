// The reader's time zone, read from the request's cookie. Server only:
// lib/zone has the rest.

import { cookies } from 'next/headers';
import { DEFAULT_ZONE, ZONE_COOKIE, toZone } from './zone.ts';

/** The zone of the request's reader; UTC until the browser has said. */
export async function readZone(): Promise<string> {
  return toZone((await cookies()).get(ZONE_COOKIE)?.value) ?? DEFAULT_ZONE;
}
