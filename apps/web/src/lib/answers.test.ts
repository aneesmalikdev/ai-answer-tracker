import { describe, expect, it } from 'vitest';
import {
  activeFilters,
  analysisLine as analysisLineIn,
  callFacts as callFactsIn,
  dayOfRange,
  daysBetween,
  markFirst,
  narrowToDay,
  noBrandReason,
  noLatencyReason,
  outcomeLabel,
  promptOption,
  safeUrl,
  toFilters,
  words,
} from './answers.ts';

// The times below are written for a reader in Dubai, four hours ahead of UTC.
const DUBAI = 'Asia/Dubai';
const callFacts = (call: Parameters<typeof callFactsIn>[0]) =>
  callFactsIn(call, DUBAI);
const analysisLine = (analysis: Parameters<typeof analysisLineIn>[0]) =>
  analysisLineIn(analysis, DUBAI);

describe('toFilters', () => {
  it('reads the five filters of the list', () => {
    expect(
      toFilters({
        engineId: 'openai',
        promptId: '7',
        brandId: '3',
        status: 'failed',
        day: '2026-12-10',
      }),
    ).toEqual({
      engineId: 'openai',
      promptId: 7,
      brandId: 3,
      status: 'failed',
      day: '2026-12-10',
    });
  });

  it('takes `engine` for `engineId`', () => {
    expect(toFilters({ engine: 'google' }).engineId).toBe('google');
    expect(toFilters({ engine: 'google', engineId: 'openai' }).engineId).toBe(
      'openai',
    );
  });

  it('leaves out what is empty or not allowed', () => {
    expect(
      toFilters({
        engineId: '',
        promptId: '',
        brandId: 'x',
        status: 'done',
        day: '10 Dec',
      }),
    ).toEqual({
      engineId: undefined,
      promptId: undefined,
      brandId: undefined,
      status: undefined,
      day: undefined,
    });
  });
});

describe('dayOfRange', () => {
  it('reads a range of one day as the day filter over the whole period', () => {
    expect(dayOfRange({ from: '2026-12-10', to: '2026-12-10' })).toEqual({
      range: {},
      day: '2026-12-10',
    });
  });

  it('leaves a longer range, an open range, and a chosen day as they are', () => {
    const week = { from: '2026-12-05', to: '2026-12-11' };
    expect(dayOfRange(week)).toEqual({ range: week, day: undefined });
    expect(dayOfRange({ from: '2026-12-05' })).toEqual({
      range: { from: '2026-12-05' },
      day: undefined,
    });
    const one = { from: '2026-12-10', to: '2026-12-10' };
    expect(dayOfRange(one, '2026-12-10')).toEqual({
      range: one,
      day: '2026-12-10',
    });
  });
});

describe('narrowToDay', () => {
  it('keeps the range when no day is chosen', () => {
    const range = { from: '2026-12-05', to: '2026-12-11' };
    expect(narrowToDay(range)).toBe(range);
  });

  it('asks for the one day when it is inside the range', () => {
    expect(
      narrowToDay({ from: '2026-12-05', to: '2026-12-11' }, '2026-12-10'),
    ).toEqual({ from: '2026-12-10', to: '2026-12-10' });
    expect(narrowToDay({}, '2026-12-10')).toEqual({
      from: '2026-12-10',
      to: '2026-12-10',
    });
  });

  it('gives a range that matches nothing for a day outside the range', () => {
    const before = narrowToDay(
      { from: '2026-12-05', to: '2026-12-11' },
      '2026-12-03',
    );
    expect(before.from! > before.to!).toBe(true);
    const after = narrowToDay({ to: '2026-12-11' }, '2026-12-12');
    expect(after.from! > after.to!).toBe(true);
  });
});

describe('daysBetween', () => {
  it('lists every day, oldest first, across a month end', () => {
    expect(daysBetween('2026-11-29', '2026-12-02')).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
    ]);
    expect(daysBetween('2026-12-10', '2026-12-10')).toEqual(['2026-12-10']);
  });

  it('is empty without both ends', () => {
    expect(daysBetween(null, null)).toEqual([]);
    expect(daysBetween('2026-12-10', null)).toEqual([]);
    expect(daysBetween('2026-12-11', '2026-12-10')).toEqual([]);
  });

  it('keeps the newest days when there are too many', () => {
    expect(daysBetween('2026-01-01', '2026-12-10', 2)).toEqual([
      '2026-12-09',
      '2026-12-10',
    ]);
  });
});

describe('promptOption', () => {
  it('cuts a long prompt to 60 characters', () => {
    const long = 'x'.repeat(61);
    expect(promptOption(long)).toBe(`${'x'.repeat(58)}…`);
    expect(promptOption('x'.repeat(60))).toBe('x'.repeat(60));
  });
});

describe('activeFilters', () => {
  const names = {
    engines: {
      openai: 'OpenAI',
      anthropic: 'Anthropic',
      google: 'Gemini',
      perplexity: 'Perplexity',
    },
    prompts: new Map([[7, 'best tool?']]),
    brands: new Map([[3, 'Acme']]),
  };

  it('names each filter in force, in the order of the form', () => {
    expect(
      activeFilters(
        {
          day: '2026-12-10',
          status: 'failed',
          brandId: 3,
          promptId: 7,
          engineId: 'google',
        },
        names,
      ),
    ).toEqual([
      { key: 'engineId', label: 'Gemini' },
      { key: 'promptId', label: 'best tool?' },
      { key: 'brandId', label: 'Acme' },
      { key: 'status', label: 'failed' },
      { key: 'day', label: '10 Dec 2026' },
    ]);
  });

  it('is empty with no filter, and names an unknown id by its number', () => {
    expect(activeFilters({}, names)).toEqual([]);
    expect(activeFilters({ promptId: 9, brandId: 8 }, names)).toEqual([
      { key: 'promptId', label: 'prompt 9' },
      { key: 'brandId', label: 'brand 8' },
    ]);
  });
});

describe('why a cell is empty', () => {
  it('tells the five reasons for no first brand apart', () => {
    expect(noBrandReason({ status: 'failed', parseStatus: 'none' })).toBe(
      'call failed',
    );
    expect(noBrandReason({ status: 'running', parseStatus: 'none' })).toBe(
      'not answered yet',
    );
    expect(noBrandReason({ status: 'ok', parseStatus: 'failed' })).toBe(
      'parser failed',
    );
    expect(noBrandReason({ status: 'ok', parseStatus: 'queued' })).toBe(
      'not parsed yet',
    );
    expect(noBrandReason({ status: 'ok', parseStatus: 'parsed' })).toBe(
      'no tracked brand',
    );
  });

  it('says why a call has no latency', () => {
    expect(noLatencyReason('failed')).toBe('no successful try');
    expect(noLatencyReason('pending')).toBe('not answered yet');
    expect(noLatencyReason('ok')).toBe('not recorded');
  });
});

describe('small labels', () => {
  it('writes an enum value as words', () => {
    expect(words('top_pick')).toBe('Top pick');
    expect(words('ease_of_use')).toBe('Ease of use');
    expect(words('positive')).toBe('Positive');
    expect(outcomeLabel('retryable_error')).toBe('retryable error');
  });

  it('makes a link only of an http or https address', () => {
    expect(safeUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeUrl('http://example.com')).toBe('http://example.com');
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('not a url')).toBeNull();
  });
});

describe('markFirst', () => {
  const mentions = [
    { brandId: 2, name: 'Bold', position: 1 },
    { brandId: 1, name: 'Acme AI', position: 2 },
  ];

  it('puts the position on the first place a brand is named, and only there', () => {
    expect(
      markFirst(
        [
          { text: 'Bold', brandId: 2 },
          { text: ' beats ' },
          { text: 'Acme', brandId: 1 },
          { text: '. ' },
          { text: 'Bold', brandId: 2 },
        ],
        mentions,
      ),
    ).toEqual([
      { text: 'Bold', brandId: 2, name: 'Bold', position: 1 },
      { text: ' beats ' },
      { text: 'Acme', brandId: 1, name: 'Acme AI', position: 2 },
      { text: '. ' },
      { text: 'Bold', brandId: 2, name: 'Bold' },
    ]);
  });

  it('leaves a segment alone when its brand is not among the mentions', () => {
    expect(markFirst([{ text: 'Zed', brandId: 9 }], mentions)).toEqual([
      { text: 'Zed', brandId: 9 },
    ]);
  });
});

describe('callFacts', () => {
  const ok = {
    engine: { id: 'openai', label: 'OpenAI API, web search on', model: 'm-1' },
    model: 'm-1-2026',
    slot: '2026-12-10T06:00:00.000Z',
    sampleNo: 1,
    status: 'ok',
    parseStatus: 'parsed',
    completedAt: '2026-12-10T06:00:09.000Z',
    latencyMs: 4100,
    inputTokens: 1200,
    outputTokens: 0,
    searchCalls: 2,
    costUsd: 0.0196,
    parserVersion: 2,
    parsedAt: '2026-12-11T03:10:00.000Z',
  } as const;
  const byLabel = (facts: ReturnType<typeof callFacts>) =>
    Object.fromEntries(facts.map((fact) => [fact.label, fact]));

  it('lists the facts of an answer in order', () => {
    const facts = callFacts(ok);

    expect(facts.map((fact) => fact.label)).toEqual([
      'Engine',
      'Model',
      'Scheduled run',
      'Completed',
      'Latency',
      'Input tokens',
      'Output tokens',
      'Web searches',
      'Estimated cost',
      'Parser',
    ]);
    const fact = byLabel(facts);
    expect(fact['Model']).toEqual({
      label: 'Model',
      value: 'm-1-2026',
      why: 'reported by the provider',
    });
    expect(fact['Scheduled run']?.value).toBe('10 Dec 2026, 10:00');
    expect(fact['Latency']?.value).toBe('4.1 s');
    expect(fact['Input tokens']?.value).toBe('1,200');
    // A real zero stays a zero.
    expect(fact['Output tokens']).toEqual({
      label: 'Output tokens',
      value: '0',
    });
    expect(fact['Estimated cost']).toEqual({
      label: 'Estimated cost',
      value: '$0.020',
      why: 'from price lists',
    });
    expect(fact['Parser']).toEqual({
      label: 'Parser',
      value: 'version 2',
      why: 'read 11 Dec 2026, 07:10',
    });
  });

  it('gives a dash and the reason for what a failed call lacks', () => {
    const fact = byLabel(
      callFacts({
        ...ok,
        status: 'failed',
        parseStatus: 'none',
        model: null,
        completedAt: null,
        latencyMs: null,
        inputTokens: null,
        outputTokens: null,
        searchCalls: null,
        costUsd: null,
        parserVersion: null,
        parsedAt: null,
      }),
    );

    expect(fact['Model']).toEqual({
      label: 'Model',
      value: 'm-1',
      why: 'requested; the provider reported none',
    });
    expect(fact['Completed']?.why).toBe('the call failed');
    expect(fact['Latency']).toEqual({
      label: 'Latency',
      value: '–',
      why: 'no successful try',
    });
    expect(fact['Input tokens']?.why).toBe('no answer');
    expect(fact['Estimated cost']?.why).toBe('failed calls have no cost');
    expect(fact['Parser']?.why).toBe('nothing to parse');
  });

  it('tells a waiting call and an unparsed answer apart', () => {
    const waiting = byLabel(
      callFacts({
        ...ok,
        status: 'pending',
        parseStatus: 'none',
        completedAt: null,
        latencyMs: null,
        costUsd: null,
        parserVersion: null,
        parsedAt: null,
      }),
    );
    expect(waiting['Latency']?.why).toBe('not answered yet');
    expect(waiting['Parser']?.why).toBe('not answered yet');

    const queued = { ...ok, parserVersion: null, parsedAt: null };
    expect(
      byLabel(callFacts({ ...queued, parseStatus: 'queued' }))['Parser']?.why,
    ).toBe('not parsed yet');
    expect(
      byLabel(callFacts({ ...queued, parseStatus: 'failed' }))['Parser']?.why,
    ).toBe('the parser stopped with an error');
    expect(
      byLabel(callFacts({ ...ok, costUsd: null }))['Estimated cost']?.why,
    ).toBe('no price known');
  });

  it('names the sample when a question is asked more than once in a run', () => {
    expect(
      byLabel(callFacts({ ...ok, sampleNo: 3 }))['Scheduled run']?.why,
    ).toBe('sample 3 of this run');
  });
});

describe('analysisLine', () => {
  const done = {
    status: 'done',
    analysisVersion: 2,
    model: 'reader-1',
    analysedAt: '2026-12-11T03:12:00.000Z',
  } as const;

  it('says which model read the answer and when', () => {
    expect(analysisLine(done)).toBe(
      'Read by reader-1 on 11 Dec 2026, 07:12 (reading version 2).',
    );
  });

  it('says so when the stage failed or has not read the answer', () => {
    expect(analysisLine({ ...done, status: 'failed', model: null })).toBe(
      'The model stage tried to read this answer on 11 Dec 2026, 07:12 (reading version 2) and failed.',
    );
    expect(analysisLine(null)).toBeNull();
  });
});
