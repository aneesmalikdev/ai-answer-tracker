import { describe, expect, it, vi } from 'vitest';
import { ANALYSIS_VERSION } from '../contracts/analysis.ts';
import { enqueueAnalysis } from './analyse-task.ts';

describe('analysis tasks', () => {
  it('enqueues the answer id under the plain name: both versions and no round', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);

    await enqueueAnalysis({ enqueue }, 42, 3);

    expect(enqueue).toHaveBeenCalledWith(
      'analyse',
      { responseId: 42, analysisVersion: ANALYSIS_VERSION },
      { dedupeKey: `analyse-42-v${ANALYSIS_VERSION}-p3` },
    );
  });

  it('adds the round to the name, so a used name does not stop the task', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);

    await enqueueAnalysis({ enqueue }, 42, 3, '20261210143005');

    expect(enqueue).toHaveBeenCalledWith(
      'analyse',
      { responseId: 42, analysisVersion: ANALYSIS_VERSION },
      { dedupeKey: `analyse-42-v${ANALYSIS_VERSION}-p3-r20261210143005` },
    );
  });
});
