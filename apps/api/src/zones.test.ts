import { describe, expect, it } from 'vitest';
import { zoneTable } from './zones.ts';

describe('the zone table', () => {
  const table = zoneTable(['Asia/Dubai', 'Asia/Kolkata', 'Etc/UTC', 'UTC']);

  it('keeps a name PostgreSQL has', () => {
    expect(table.find('Asia/Dubai')).toBe('Asia/Dubai');
    expect(table.find('UTC')).toBe('UTC');
  });

  it("finds PostgreSQL's name for an older name of the same zone", () => {
    // Chrome reports India as Asia/Calcutta.
    expect(table.find('Asia/Calcutta')).toBe('Asia/Kolkata');
  });

  it('has nothing for a zone PostgreSQL lacks, or for no zone at all', () => {
    expect(table.find('Europe/Paris')).toBeNull();
    expect(table.find('Mars/Olympus_Mons')).toBeNull();
  });
});
