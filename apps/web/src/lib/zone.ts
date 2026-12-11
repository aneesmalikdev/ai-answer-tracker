// The reader's time zone. The browser reports it and keeps it in a cookie
// (components/zone-sync), so the server prints every time in it and asks the
// API to count the days in it. Until the cookie exists, and for a reader with
// no JavaScript, the zone is UTC.

import { TimeZoneSchema } from '@tracker/core';

export const ZONE_COOKIE = 'tz';

/** A year, in seconds. */
export const ZONE_MAX_AGE = 60 * 60 * 24 * 365;

/** The zone of a reader whose browser has not said. */
export const DEFAULT_ZONE = 'UTC';

/** The zone a cookie names, or null when it names none the API accepts. */
export function toZone(value: string | null | undefined): string | null {
  const parsed = TimeZoneSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * The cookie that keeps the zone. A zone name holds only letters, digits,
 * and `_/+-`, which a cookie value may hold as they are.
 */
export function zoneCookie(zone: string): string {
  return `${ZONE_COOKIE}=${zone}; path=/; max-age=${ZONE_MAX_AGE}; samesite=lax`;
}

/** The zone's short name now: "UTC", "GMT+4", "EST". */
export function zoneLabel(zone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    timeZoneName: 'short',
  }).formatToParts(now);
  return parts.find((part) => part.type === 'timeZoneName')?.value ?? zone;
}

/** The sentence that says which zone the page's times are in. */
export function zoneSentence(zone: string, now: Date = new Date()): string {
  const label = zoneLabel(zone, now);
  if (label === 'UTC') return 'Times and days are UTC.';
  return `Times and days are in your time zone, ${zone.replaceAll('_', ' ')} (${label}).`;
}
