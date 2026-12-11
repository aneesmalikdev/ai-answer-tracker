// What the model stage read about a set of mentions, shaped for the reading
// tables and bars: the mix of roles, the mix of sentiment, the rare exceptions
// as counts, and net sentiment as a place on a track from -1 to +1.

import type { PerceptionStats } from '@tracker/core';
import { NONE, THIN, count, percent, rate, type RateView } from './format.ts';

/** One part of a stacked bar, with the count written beside it. */
export interface ReadingSegment {
  label: string;
  /** The classes of the segment: "sg r1". The second one is its colour key. */
  className: string;
  count: string;
  /** Its share of the bar as a CSS width. */
  width: string;
  /** The same share as a percentage, or "–". */
  share: string;
}

export interface ReadingView {
  /** Mentions the model has read: the sample of everything else here. */
  analysed: string;
  /** Mentions in all, read or not. */
  mentions: string;
  /** Nothing has been read yet. */
  none: boolean;
  /** "310 of 342 mentions read" while the stage is behind, otherwise "". */
  coverage: string;
  roles: ReadingSegment[];
  sentiment: ReadingSegment[];
  /** "4 top pick · 291 recommended · 15 mentioned" */
  rolesText: string;
  /** "212 positive · 97 neutral" */
  sentimentText: string;
  /** "0 cautioned · 1 mixed · 0 negative" */
  exceptions: string;
  net: {
    /** "+0.68", "−0.10", "0.00", or "–". */
    value: string;
    /** Where the dot sits on the track, as a CSS `left`. */
    left: string;
    sample: string;
    className: '' | 'thin' | 'nd';
  };
  /** Top pick or recommended, of the mentions read. */
  recommended: RateView;
}

const ROLES = [
  ['top_pick', 'Top pick', 'sg r1'],
  ['recommended', 'Recommended', 'sg r2'],
  ['mentioned', 'Mentioned', 'sg r3'],
  ['cautioned', 'Cautioned', 'sg r4'],
] as const;

const SENTIMENTS = [
  ['positive', 'Positive', 'sg s1'],
  ['neutral', 'Neutral', 'sg s2'],
  ['mixed', 'Mixed', 'sg s3'],
  ['negative', 'Negative', 'sg s4'],
] as const;

export function reading(stats: PerceptionStats): ReadingView {
  const { analysed, roles, sentiment } = stats;
  const none = analysed === 0;
  const net = stats.netSentiment.value;
  const segment = (label: string, className: string, n: number) => ({
    label,
    className,
    count: count(n),
    width: none ? '0%' : `${(n / analysed) * 100}%`,
    share: none ? NONE : percent(n / analysed),
  });
  return {
    analysed: count(analysed),
    mentions: count(stats.mentions),
    none,
    coverage:
      analysed < stats.mentions
        ? `${count(analysed)} of ${count(stats.mentions)} mentions read`
        : '',
    roles: ROLES.map(([key, label, cls]) => segment(label, cls, roles[key])),
    sentiment: SENTIMENTS.map(([key, label, cls]) =>
      segment(label, cls, sentiment[key]),
    ),
    rolesText: none
      ? 'not read yet'
      : `${count(roles.top_pick)} top pick · ${count(roles.recommended)} recommended · ${count(roles.mentioned)} mentioned`,
    sentimentText: none
      ? 'not read yet'
      : `${count(sentiment.positive)} positive · ${count(sentiment.neutral)} neutral`,
    exceptions: none
      ? NONE
      : `${count(roles.cautioned)} cautioned · ${count(sentiment.mixed)} mixed · ${count(sentiment.negative)} negative`,
    net: {
      value:
        net === null
          ? NONE
          : `${net > 0 ? '+' : net < 0 ? '−' : ''}${Math.abs(net).toFixed(2)}`,
      left: net === null ? '50%' : `${((net + 1) / 2) * 100}%`,
      sample: none ? 'not read yet' : `n ${count(analysed)}`,
      className: none ? 'nd' : analysed < THIN ? 'thin' : '',
    },
    recommended: rate(stats.recommendedRate, { why: 'not read yet' }),
  };
}

/** Several sets of readings as one: all brands of an engine, for example. */
export function sumReadings(list: PerceptionStats[]): PerceptionStats {
  const sum = {
    mentions: 0,
    analysed: 0,
    sentiment: { positive: 0, neutral: 0, mixed: 0, negative: 0 },
    roles: { top_pick: 0, recommended: 0, mentioned: 0, cautioned: 0 },
  };
  for (const item of list) {
    sum.mentions += item.mentions;
    sum.analysed += item.analysed;
    for (const [key] of SENTIMENTS) sum.sentiment[key] += item.sentiment[key];
    for (const [key] of ROLES) sum.roles[key] += item.roles[key];
  }
  const n = sum.analysed;
  const recommended = sum.roles.top_pick + sum.roles.recommended;
  return {
    ...sum,
    netSentiment: {
      value: n ? (sum.sentiment.positive - sum.sentiment.negative) / n : null,
      n,
    },
    recommendedRate: {
      value: n ? recommended / n : null,
      count: recommended,
      n,
    },
  };
}
