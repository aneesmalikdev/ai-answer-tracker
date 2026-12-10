import {
  ANALYSIS_STATUSES,
  MENTION_ROLES as DB_ROLES,
  SENTIMENTS as DB_SENTIMENTS,
} from '@tracker/db';
import { describe, expect, it } from 'vitest';
import {
  MAX_OTHER_PRODUCTS,
  MENTION_ROLES,
  SENTIMENTS,
} from '../contracts/analysis.ts';
import { EngineError } from '../contracts/engine.ts';
import { checkReply, nameKey } from './check.ts';
import { fakeReply } from './fake.ts';

const text =
  'For most teams **Acme** is the best choice: it is cheap and quick to set up. ' +
  'Summit costs more, but its reports are deeper. Some people also use Tidewater or SE Ranking.';
const named = [
  { id: 1, name: 'Acme' },
  { id: 2, name: 'Summit' },
];
const tracked = ['Acme', 'Summit', 'Summit HQ', 'Orbit'];

const product = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  sentiment: 'positive',
  role: 'recommended',
  strengths: [],
  best_for: '',
  evidence: '',
  ...over,
});

describe('the lists the database checks', () => {
  it('are the lists of the contract', () => {
    expect(DB_SENTIMENTS).toEqual(SENTIMENTS);
    expect(DB_ROLES).toEqual(MENTION_ROLES);
    expect(ANALYSIS_STATUSES).toEqual(['done', 'failed']);
  });
});

describe('nameKey', () => {
  it('gives two spellings of one product the same key', () => {
    expect(nameKey('SE Ranking')).toBe('seranking');
    expect(nameKey('SERanking')).toBe('seranking');
    expect(nameKey(' Peec.AI ')).toBe('peecai');
  });
});

describe('checkReply', () => {
  it('keeps a complete reply, in the order of the brands it was given', () => {
    const result = checkReply(
      {
        products: [
          product('Summit', {
            sentiment: 'mixed',
            strengths: ['reporting'],
            evidence: 'Summit costs more, but its reports are deeper.',
          }),
          product('acme', {
            role: 'top_pick',
            strengths: ['price', 'ease_of_use'],
            best_for: 'most teams',
            evidence: 'Acme is the best choice',
          }),
        ],
        others: ['Tidewater'],
      },
      { text, named, tracked },
    );

    expect(result.mentions).toEqual([
      {
        brandId: 1,
        sentiment: 'positive',
        role: 'top_pick',
        strengths: ['price', 'ease_of_use'],
        bestFor: 'most teams',
        // Found in the answer although the answer writes **Acme**.
        evidence: 'Acme is the best choice',
      },
      {
        brandId: 2,
        sentiment: 'mixed',
        role: 'recommended',
        strengths: ['reporting'],
        bestFor: null,
        evidence: 'Summit costs more, but its reports are deeper.',
      },
    ]);
    expect(result.others).toEqual([
      { name: 'Tidewater', nameKey: 'tidewater' },
    ]);
  });

  it('drops a quote that is not in the answer', () => {
    const result = checkReply(
      {
        products: [
          product('Acme', { evidence: 'Acme is loved by every customer.' }),
          product('Summit'),
        ],
        others: [],
      },
      { text, named, tracked },
    );
    expect(result.mentions[0]!.evidence).toBeNull();
  });

  it('drops strengths outside the list, repeats, and any past the third', () => {
    const result = checkReply(
      {
        products: [
          product('Acme', {
            strengths: [
              'price',
              'magic',
              'price',
              'support',
              'coverage',
              'features',
            ],
          }),
          product('Summit'),
        ],
        others: [],
      },
      { text, named, tracked },
    );
    expect(result.mentions[0]!.strengths).toEqual([
      'price',
      'support',
      'coverage',
    ]);
  });

  it('keeps an other product only when the answer names it and the project does not track it', () => {
    const result = checkReply(
      {
        products: [product('Acme'), product('Summit')],
        others: [
          'Tidewater',
          'SERanking', // the answer writes "SE Ranking"
          'tidewater', // a repeat
          'Summit HQ', // an alias of a tracked brand
          'Orbit', // tracked, and not in the answer
          'Nimbus', // not in the answer
          '  ',
        ],
      },
      { text, named, tracked },
    );
    expect(result.others).toEqual([
      { name: 'Tidewater', nameKey: 'tidewater' },
      { name: 'SERanking', nameKey: 'seranking' },
    ]);
  });

  it(`keeps at most ${MAX_OTHER_PRODUCTS} other products`, () => {
    const names = Array.from({ length: 60 }, (_, i) => `Tool${i}x`);
    const result = checkReply(
      { products: [], others: names },
      { text: names.join(', '), named: [], tracked: [] },
    );
    expect(result.others).toHaveLength(MAX_OTHER_PRODUCTS);
  });

  it.each([
    ['a product is missing', { products: [product('Acme')], others: [] }],
    [
      'a product is described twice',
      { products: [product('Acme'), product('ACME')], others: [] },
    ],
    [
      'a product was not asked about',
      {
        products: [product('Acme'), product('Summit'), product('Orbit')],
        others: [],
      },
    ],
    [
      'another product stands in for one that was asked about',
      { products: [product('Acme'), product('Orbit')], others: [] },
    ],
    [
      'a value is outside its list',
      {
        products: [
          product('Acme', { sentiment: 'glowing' }),
          product('Summit'),
        ],
        others: [],
      },
    ],
    ['the reply is not the object asked for', 'Acme is great.'],
  ])('rejects the reply when %s, so the call is tried again', (_case, json) => {
    const check = () => checkReply(json, { text, named, tracked });
    expect(check).toThrow(EngineError);
    try {
      check();
    } catch (error) {
      expect((error as EngineError).kind).toBe('retryable');
    }
  });

  it('accepts what the fake analyser makes up', () => {
    const reply = fakeReply(
      { text, products: named.map((brand) => brand.name) },
      ['Tidewater', 'Nimbus'],
    );
    const result = checkReply(reply, { text, named, tracked });
    expect(result.mentions.map((m) => m.brandId)).toEqual([1, 2]);
    expect(result.mentions[0]!.role).toBe('top_pick');
    expect(result.mentions.every((m) => m.evidence !== null)).toBe(true);
    expect(result.others.map((other) => other.name)).toEqual(['Tidewater']);
  });
});
