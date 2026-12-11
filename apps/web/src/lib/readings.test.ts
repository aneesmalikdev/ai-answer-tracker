import type { PerceptionStats } from '@tracker/core';
import { describe, expect, it } from 'vitest';
import { reading, sumReadings } from './readings.ts';

const stats: PerceptionStats = {
  mentions: 342,
  analysed: 310,
  sentiment: { positive: 212, neutral: 97, mixed: 1, negative: 0 },
  roles: { top_pick: 4, recommended: 291, mentioned: 15, cautioned: 0 },
  netSentiment: { value: 212 / 310, n: 310 },
  recommendedRate: { value: 295 / 310, count: 295, n: 310 },
};

const unread: PerceptionStats = {
  mentions: 12,
  analysed: 0,
  sentiment: { positive: 0, neutral: 0, mixed: 0, negative: 0 },
  roles: { top_pick: 0, recommended: 0, mentioned: 0, cautioned: 0 },
  netSentiment: { value: null, n: 0 },
  recommendedRate: { value: null, count: 0, n: 0 },
};

describe('a reading as the tables print it', () => {
  it('writes the mix of roles and the exceptions as counts', () => {
    const view = reading(stats);
    expect(view.analysed).toBe('310');
    expect(view.coverage).toBe('310 of 342 mentions read');
    expect(view.rolesText).toBe('4 top pick · 291 recommended · 15 mentioned');
    expect(view.sentimentText).toBe('212 positive · 97 neutral');
    expect(view.exceptions).toBe('0 cautioned · 1 mixed · 0 negative');
    expect(view.roles.map((part) => part.className)).toEqual([
      'sg r1',
      'sg r2',
      'sg r3',
      'sg r4',
    ]);
    expect(view.roles[1]).toMatchObject({
      label: 'Recommended',
      count: '291',
      share: '94%',
    });
    expect(view.recommended.value).toBe('95%');
  });

  it('places net sentiment on the track from -1 to +1', () => {
    expect(reading(stats).net).toEqual({
      value: '+0.68',
      left: `${((212 / 310 + 1) / 2) * 100}%`,
      sample: 'n 310',
      className: '',
    });
    const negative = reading({
      ...stats,
      netSentiment: { value: -0.1, n: 20 },
      analysed: 20,
    });
    expect(negative.net.value).toBe('−0.10');
    expect(negative.net.className).toBe('thin');
  });

  it('says "not read yet" where the model has read nothing', () => {
    const view = reading(unread);
    expect(view.none).toBe(true);
    expect(view.rolesText).toBe('not read yet');
    expect(view.exceptions).toBe('–');
    expect(view.net).toEqual({
      value: '–',
      left: '50%',
      sample: 'not read yet',
      className: 'nd',
    });
    expect(view.roles.every((part) => part.width === '0%')).toBe(true);
    expect(view.recommended).toMatchObject({
      value: '–',
      sample: 'not read yet',
    });
  });

  it('adds several sets of readings up', () => {
    const sum = sumReadings([stats, stats, unread]);
    expect(sum.mentions).toBe(696);
    expect(sum.analysed).toBe(620);
    expect(sum.roles.recommended).toBe(582);
    expect(sum.netSentiment).toEqual({ value: 424 / 620, n: 620 });
    expect(sum.recommendedRate).toEqual({
      value: 590 / 620,
      count: 590,
      n: 620,
    });
    expect(sumReadings([unread]).netSentiment).toEqual({ value: null, n: 0 });
  });
});
