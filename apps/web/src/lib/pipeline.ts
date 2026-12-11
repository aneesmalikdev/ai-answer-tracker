// What the Pipeline page works out from the API's numbers: a median and a
// 95th percentile as two figures with one sample, and the failed calls.

import type { Percentiles, PipelineStats } from '@tracker/core';
import { NONE, THIN, count, seconds } from './format.ts';

export interface PercentilesView {
  /** The median, or "–". */
  p50: string;
  /** The 95th percentile, or "–". */
  p95: string;
  /** "n 398", or why there is no figure. */
  sample: string;
  /** "nd" for no data, "thin" for a sample under THIN, otherwise "". */
  className: '' | 'thin' | 'nd';
  n: number;
}

/** Two durations measured on the same things. `why` says what was missing. */
export function percentiles(
  value: Percentiles,
  why = 'no data',
): PercentilesView {
  const none = value.n === 0 || value.p50 === null || value.p95 === null;
  return {
    p50: none ? NONE : seconds(value.p50),
    p95: none ? NONE : seconds(value.p95),
    sample: none ? why : `n ${count(value.n)}`,
    className: none ? 'nd' : value.n < THIN ? 'thin' : '',
    n: value.n,
  };
}

/** The sample line of a tile: "n 398 successful calls", or the reason alone. */
export function sampleOf(view: PercentilesView, things: string): string {
  return view.className === 'nd' ? view.sample : `${view.sample} ${things}`;
}

/** Finished calls that did not end `ok`. */
export function failedCalls(stats: Pick<PipelineStats, 'calls' | 'okRate'>) {
  return stats.calls - stats.okRate.count;
}
