// What the Engines page works out from the engine profiles: the notice about
// engines with few answers, and whether one engine supplies most citations.

import type { EngineId, EngineProfile } from '@tracker/core';
import { ENGINES } from './engines.ts';
import { THIN, count } from './format.ts';
import { between, sampleRange } from './prompts.ts';

/** "a", "a and b", "a, b and c". */
export function listing(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/**
 * The notice above the page when some engines have fewer than 30 answers, so
 * every number of theirs is thin. Null when none has. An engine with no
 * answers has no numbers at all, and the tables say so cell by cell.
 */
export function thinEnginesNotice(
  profiles: Pick<EngineProfile, 'engineId' | 'answers'>[],
): string | null {
  const thin = profiles.filter((p) => p.answers > 0 && p.answers < THIN);
  if (thin.length === 0) return null;
  const solid = profiles.filter((p) => p.answers >= THIN);
  const names = listing(thin.map((p) => ENGINES[p.engineId].name));
  const counts = listing(thin.map((p) => count(p.answers)));
  if (solid.length === 0) {
    return thin.length === 1
      ? `${names} has ${counts} answers so far. Every number on this page is thin.`
      : `The engines have ${counts} answers so far (${names}). Every number on this page is thin.`;
  }
  const others = sampleRange(solid.map((p) => p.answers));
  const only = solid.length === 1 ? solid[0] : undefined;
  const against = others
    ? `, against ${between(others)} for ${only ? ENGINES[only.engineId].name : 'each of the others'}`
    : '';
  return thin.length === 1
    ? `${names} has ${counts} answers so far${against}. Every ${names} number on this page is thin.`
    : `${names} have ${counts} answers so far${against}. Every number of theirs on this page is thin.`;
}

/**
 * The engine whose answers hold more than half of all citations, or null.
 * An engine's citations are the sample of its own-site citation rate.
 */
export function mostCitations(
  profiles: Pick<EngineProfile, 'engineId' | 'ownSiteCitationRate'>[],
): EngineId | null {
  const total = profiles.reduce((sum, p) => sum + p.ownSiteCitationRate.n, 0);
  const top = profiles.find((p) => p.ownSiteCitationRate.n * 2 > total);
  return top ? top.engineId : null;
}
