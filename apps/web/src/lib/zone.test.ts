import { describe, expect, it } from 'vitest';
import { toZone, zoneCookie, zoneLabel, zoneSentence } from './zone.ts';

describe("the reader's time zone", () => {
  it('takes a zone name from the cookie, and nothing else', () => {
    expect(toZone('Asia/Dubai')).toBe('Asia/Dubai');
    expect(toZone('America/Argentina/Buenos_Aires')).toBe(
      'America/Argentina/Buenos_Aires',
    );
    for (const value of [undefined, null, '', '+04:00', 'Mars/Base', 'a;b']) {
      expect(toZone(value)).toBeNull();
    }
  });

  it('keeps the zone in a cookie for a year', () => {
    expect(zoneCookie('Asia/Dubai')).toBe(
      'tz=Asia/Dubai; path=/; max-age=31536000; samesite=lax',
    );
  });

  it('names the zone briefly, as it stands on the day', () => {
    const winter = new Date('2026-12-11T12:00:00Z');
    expect(zoneLabel('UTC', winter)).toBe('UTC');
    expect(zoneLabel('Asia/Dubai', winter)).toBe('GMT+4');
    expect(zoneLabel('America/New_York', winter)).toBe('EST');
    expect(
      zoneLabel('America/New_York', new Date('2026-07-01T12:00:00Z')),
    ).toBe('EDT');
  });

  it('says which zone the times are in', () => {
    const now = new Date('2026-12-11T12:00:00Z');
    expect(zoneSentence('UTC', now)).toBe('Times and days are UTC.');
    expect(zoneSentence('America/Los_Angeles', now)).toBe(
      'Times and days are in your time zone, America/Los Angeles (PST).',
    );
  });
});
