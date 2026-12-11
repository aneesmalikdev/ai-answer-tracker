// What the Sources page works out: the split of the citations by kind of
// site, and an engine's answers that cite a domain as a share of its answers.

import type { SourceKind, SourcesResponse } from '@tracker/core';
import { NONE, count, percent } from './format.ts';

export const KIND_LABELS: Record<SourceKind, string> = {
  tracked_brand: 'Tracked brand',
  community: 'Community',
  video: 'Video',
  reviews: 'Reviews',
  other: 'Other',
};

/**
 * The two kinds the bar draws, in its order, each with the colour class
 * design.css has for it. The design gives no colour to the other three.
 */
const DRAWN: [SourceKind, string][] = [
  ['other', 'k1'],
  ['tracked_brand', 'k2'],
];

/** Under this share of the citations, the kinds not drawn are "too few". */
export const FEW_SHARE = 0.05;

export interface KindSplit {
  /** The parts of the bar. */
  drawn: {
    label: string;
    /** "k1" or "k2": the colour of the part and of its key. */
    color: string;
    /** For the part itself: "sg k1". */
    className: string;
    count: string;
    width: string;
    /** "58%" */
    share: string;
  }[];
  /** The kinds with no part of their own: "Community 0 · Video 1 · Reviews 0". */
  rest: string;
  /** Their citations together. */
  restCount: number;
  /** Their share of all citations: "0.2%". */
  restShare: string;
  /** They are under FEW_SHARE together: too few to draw. */
  few: boolean;
}

/** Null when there are no citations to split. */
export function kindSplit(
  kinds: SourcesResponse['kinds'],
  citations: number,
): KindSplit | null {
  if (citations === 0) return null;
  const of = (kind: SourceKind) =>
    kinds.find((item) => item.kind === kind)?.citations ?? 0;
  const others = kinds.filter(
    (item) => !DRAWN.some(([kind]) => kind === item.kind),
  );
  const restCount = others.reduce((sum, item) => sum + item.citations, 0);
  return {
    drawn: DRAWN.map(([kind, color]) => ({
      label: KIND_LABELS[kind],
      color,
      className: `sg ${color}`,
      count: count(of(kind)),
      width: `${(of(kind) / citations) * 100}%`,
      share: percent(of(kind) / citations),
    })),
    rest: others
      .map((item) => `${KIND_LABELS[item.kind]} ${count(item.citations)}`)
      .join(' · '),
    restCount,
    restShare: percent(restCount / citations),
    few: restCount / citations < FEW_SHARE,
  };
}

/**
 * An engine's answers that cite a domain, against the engine's answers: the
 * count as text and the share as the width of a bar. An engine with no
 * answers has nothing to show: a dash and no bar.
 */
export function engineShare(
  citing: number,
  answers: number,
): { text: string; width: string | null } {
  if (answers === 0) return { text: NONE, width: null };
  return {
    text: count(citing),
    width: `${(Math.min(citing / answers, 1) * 100).toFixed(1)}%`,
  };
}
