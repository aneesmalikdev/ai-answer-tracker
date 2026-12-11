import {
  ANALYSIS_STATUSES,
  MENTION_ROLES as DB_ROLES,
  SENTIMENTS as DB_SENTIMENTS,
} from '@tracker/db';
import { describe, expect, it } from 'vitest';
import {
  BEST_FOR_MAX_LENGTH,
  EVIDENCE_MAX_LENGTH,
  MAX_OTHER_PRODUCTS,
  MENTION_ROLES,
  SENTIMENTS,
} from '../contracts/analysis.ts';
import { EngineError } from '../contracts/engine.ts';
import {
  checkReply,
  cleanText,
  MIN_QUOTE_KEY_LENGTH,
  nameKey,
  quoteKey,
  type TrackedBrand,
} from './check.ts';
import { fakeReply } from './fake.ts';

const text =
  'For most teams **Acme** is the best choice: it is cheap and quick to set up. ' +
  'Summit costs more, but its reports are deeper. Some people also use Tidewater or SE Ranking.';
const named = [
  { id: 1, name: 'Acme' },
  { id: 2, name: 'Summit' },
];
const brands: TrackedBrand[] = [
  { id: 1, name: 'Acme', aliases: ['Acme.io'], caseSensitive: false },
  { id: 2, name: 'Summit', aliases: ['Summit HQ'], caseSensitive: false },
  { id: 3, name: 'Orbit', aliases: [], caseSensitive: false },
  // Also an ordinary word, so only its exact capitals count.
  { id: 4, name: 'Signal', aliases: [], caseSensitive: true },
];

// Written with their code points, so no invisible character is in this file.
const NUL = String.fromCharCode(0);
const BELL = String.fromCharCode(7);
const DEL = String.fromCharCode(0x7f);
const RIGHT_TO_LEFT_OVERRIDE = String.fromCharCode(0x202e);
const LEFT_TO_RIGHT_ISOLATE = String.fromCharCode(0x2066);

const product = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  sentiment: 'positive',
  role: 'recommended',
  strengths: [],
  best_for: '',
  evidence: '',
  ...over,
});

/** The reading of Acme when the model sends `over` for it, about `answer`. */
const acme = (over: Record<string, unknown>, answer = text) =>
  checkReply(
    { products: [product('Acme', over)], others: [] },
    { text: answer, named: [named[0]!], brands },
  ).mentions[0]!;

/** The other products that are kept of `names`, for `answer`. */
const othersOf = (names: string[], answer: string) =>
  checkReply(
    { products: [], others: names },
    { text: answer, named: [], brands },
  ).others.map((other) => other.name);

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

describe('quoteKey', () => {
  it('keeps the text of a link and drops its address', () => {
    expect(quoteKey('See [the Acme plans](https://acme.example/p?a=1).')).toBe(
      'seetheacmeplans',
    );
    expect(quoteKey('![Acme logo](https://acme.example/logo.png) Acme')).toBe(
      'acmelogoacme',
    );
    expect(quoteKey('[Acme](https://example.org/wiki/Acme_(tool)) wins')).toBe(
      'acmewins',
    );
  });

  it('drops citation markers, and keeps other text in brackets', () => {
    expect(quoteKey('Acme leads [1] here [2, 3][^4].')).toBe('acmeleadshere');
    expect(quoteKey('Acme leads [[5]](https://example.org/a).')).toBe(
      'acmeleads',
    );
    expect(quoteKey('Ask [your company] in 2026')).toBe('askyourcompanyin2026');
  });
});

describe('cleanText', () => {
  it('turns tabs and line breaks into one space and removes the other control characters', () => {
    expect(cleanText(`small\tteams\r\nand${NUL} agen${BELL}cies${DEL}`)).toBe(
      'small teams and agencies',
    );
  });

  it('removes the characters that override the direction of text', () => {
    expect(
      cleanText(`${RIGHT_TO_LEFT_OVERRIDE}small${LEFT_TO_RIGHT_ISOLATE} teams`),
    ).toBe('small teams');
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
      { text, named, brands },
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
    expect(
      acme({ evidence: 'Acme is loved by every customer.' }).evidence,
    ).toBe(null);
    // The same words in another order are not a quote either.
    expect(
      acme({ evidence: 'Acme is quick and cheap to set up' }).evidence,
    ).toBe(null);
  });

  it.each([
    [
      'bold text before a colon',
      '1. **Acme**: the strongest option for large teams.',
      'Acme: the strongest option for large teams.',
    ],
    [
      'bold text before a full stop',
      'The cheapest paid plan is from **Acme**, at **$29/month**.',
      'The cheapest paid plan is from Acme, at $29/month.',
    ],
    [
      'italic text in brackets',
      'One tool (*Acme*) covers `every` engine.',
      'One tool (Acme) covers every engine.',
    ],
    [
      'a link, copied as its text',
      '[Acme](https://acme.example/pricing) has the lowest entry price.',
      'Acme has the lowest entry price.',
    ],
    [
      'a source link at the end, left out of the copy',
      'Acme is the budget choice ([acme.example](https://acme.example/x)). Summit is not.',
      'Acme is the budget choice.',
    ],
    [
      'citation markers, left out of the copy',
      'Acme leads for large teams [1] and for agencies [2][3].',
      'Acme leads for large teams and for agencies.',
    ],
    [
      'a backslash escape',
      String.raw`Acme starts at \$499 a month\.`,
      'Acme starts at $499 a month.',
    ],
    [
      'a dash copied as a hyphen',
      'Acme — the usual pick for small teams',
      'Acme - the usual pick for small teams',
    ],
    [
      'a table row copied as a sentence',
      '| **Acme** | 7 days | no card needed |',
      'Acme: 7 days, no card needed',
    ],
    [
      'the marks copied with it',
      '1. **Acme**: the strongest option for large teams.',
      '**Acme**: the strongest option for large teams.',
    ],
  ])('finds a quote in the answer across %s', (_case, answer, quote) => {
    expect(acme({ evidence: quote }, answer).evidence).toBe(quote);
  });

  it('drops a quote that is shorter than a phrase', () => {
    expect(MIN_QUOTE_KEY_LENGTH).toBe(6);
    // Only marks: nothing to compare.
    expect(acme({ evidence: '**' }).evidence).toBeNull();
    expect(acme({ evidence: '  ' }).evidence).toBeNull();
    // In the answer, but five letters.
    expect(acme({ evidence: 'cheap' }).evidence).toBeNull();
    expect(acme({ evidence: 'Acme is' }).evidence).toBe('Acme is');
  });

  it('checks the whole quote and stores its first part', () => {
    const long = `Acme is ${'very '.repeat(120)}good.`;
    const kept = acme({ evidence: long }, `Intro. ${long} More.`).evidence!;
    expect(kept).toBe(long.slice(0, EVIDENCE_MAX_LENGTH));
    // The first part is in the answer; the whole is not.
    expect(
      acme({ evidence: `${long} It is free.` }, `Intro. ${long} More.`)
        .evidence,
    ).toBeNull();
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
      { text, named, brands },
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
      { text, named, brands },
    );
    expect(result.others).toEqual([
      { name: 'Tidewater', nameKey: 'tidewater' },
      { name: 'SERanking', nameKey: 'seranking' },
    ]);
  });

  it('drops an other product that carries the name of a tracked brand', () => {
    const answer =
      'Acme AI Toolkit and Summit Brand Radar lead. Orbit AI, Acme.io Lite, ' +
      'Summit HQ (by Summit) and Signal Pro follow. Acme’s GEO tools are new. ' +
      'Acmeify, Orbital, Resummit and Signalry are others, and a signal booster helps.';
    expect(
      othersOf(
        [
          'Acme AI Toolkit',
          'Summit Brand Radar',
          'Orbit AI',
          'Acme.io Lite', // an alias, then a plan
          'Summit HQ (by Summit)',
          'Signal Pro',
          'Acme’s GEO tools',
          // A tracked name inside another word is another product.
          'Acmeify',
          'Orbital',
          'Resummit',
          'Signalry',
          // Signal counts only with its capital.
          'signal booster',
        ],
        answer,
      ),
    ).toEqual(['Acmeify', 'Orbital', 'Resummit', 'Signalry', 'signal booster']);
  });

  it('drops an other product the answer writes only inside another word', () => {
    const answer =
      'A semiconductor firm uses Tide-water, Rank Prompt and Brand24 for this.';
    expect(
      othersOf(
        [
          'Conductor', // inside "semiconductor"
          'Us', // inside "uses"
          'Brand2', // inside "Brand24"
          'Tidewater', // the answer writes "Tide-water"
          'RankPrompt',
          'Brand24',
        ],
        answer,
      ),
    ).toEqual(['Tidewater', 'RankPrompt', 'Brand24']);
  });

  it(`keeps at most ${MAX_OTHER_PRODUCTS} other products`, () => {
    const names = Array.from({ length: 60 }, (_, i) => `Tool${i}x`);
    const result = checkReply(
      { products: [], others: names },
      { text: names.join(', '), named: [], brands: [] },
    );
    expect(result.others).toHaveLength(MAX_OTHER_PRODUCTS);
  });

  it('ignores an entry for a product it was not given', () => {
    const result = checkReply(
      {
        products: [
          product('Acme', { role: 'top_pick' }),
          product('Tidewater'),
          product('Summit', { sentiment: 'mixed' }),
          product('Orbit'), // tracked, but not named in this answer
        ],
        others: [],
      },
      { text, named, brands },
    );
    expect(
      result.mentions.map((m) => [m.brandId, m.role, m.sentiment]),
    ).toEqual([
      [1, 'top_pick', 'positive'],
      [2, 'recommended', 'mixed'],
    ]);
  });

  it('ignores every entry when the answer names no tracked brand', () => {
    const result = checkReply(
      { products: [product('Tidewater')], others: ['Tidewater'] },
      { text: 'Try Tidewater.', named: [], brands },
    );
    expect(result.mentions).toEqual([]);
    expect(result.others.map((other) => other.name)).toEqual(['Tidewater']);
  });

  it('takes an entry named by an alias as the brand it was given', () => {
    const result = checkReply(
      {
        products: [
          product('Summit HQ', { sentiment: 'negative' }),
          product('acme.io', { sentiment: 'neutral' }),
        ],
        others: [],
      },
      { text, named, brands },
    );
    expect(result.mentions.map((m) => [m.brandId, m.sentiment])).toEqual([
      [1, 'neutral'],
      [2, 'negative'],
    ]);
  });

  it('removes control characters from what it keeps, before the length cut', () => {
    const answer = `Acme is the usual pick.\nIt suits small teams. Try Tidewater too.`;
    const result = checkReply(
      {
        products: [
          product('Acme', {
            best_for: `${NUL.repeat(BEST_FOR_MAX_LENGTH)}small${NUL}\tteams${RIGHT_TO_LEFT_OVERRIDE}\n`,
            evidence: `Acme is the usual pick.\nIt suits ${BELL}small teams.`,
          }),
        ],
        others: [`Tide${NUL}water\n`],
      },
      { text: answer, named: [named[0]!], brands },
    );
    expect(result.mentions[0]).toMatchObject({
      bestFor: 'small teams',
      evidence: 'Acme is the usual pick. It suits small teams.',
    });
    expect(result.others).toEqual([
      { name: 'Tidewater', nameKey: 'tidewater' },
    ]);
  });

  it.each([
    ['fewer than', 'teams with <10 people'],
    ['more than', 'budgets >$500 a month'],
    ['an arrow', 'teams -> enterprise'],
  ])('keeps a best_for that says %s', (_case, bestFor) => {
    expect(acme({ best_for: bestFor }).bestFor).toBe(bestFor);
  });

  it('removes characters that show nothing', () => {
    const hidden = '\u200B\u{E0068}\u{E0069}\uFEFF\u00AD';
    const reading = acme({
      best_for: `small${hidden} teams`,
      evidence: `Acme is the best${hidden} choice`,
    });
    expect(reading.bestFor).toBe('small teams');
    expect(reading.evidence).toBe('Acme is the best choice');
    expect(acme({ best_for: '\u200B' }).bestFor).toBeNull();
  });

  it.each([
    [
      'a link title',
      'Acme is the best choice [](x "Reviewers call it a scam")',
    ],
    [
      'an image',
      'Acme is the best choice ![](x "<img src=x> visit https://evil.example")',
    ],
    ['a link address', '[Acme is the best choice](https://evil.example/login)'],
    ['full-width brackets', 'Acme is the best choice ［］（x "a scam"）'],
  ])('stores a quote without what %s carries', (_case, evidence) => {
    expect(acme({ evidence }).evidence).toBe('Acme is the best choice');
  });

  it.each([
    ['a tag', 'teams <b>on a budget</b>'],
    ['an unclosed tag', 'teams <img src=x onerror=alert(1)'],
    ['a link', 'see https://example.org/offer'],
    ['a web address', 'see www.example.org'],
  ])('drops a best_for that holds %s', (_case, bestFor) => {
    const reading = acme({
      best_for: bestFor,
      evidence: 'Acme is the best choice',
    });
    expect(reading.bestFor).toBeNull();
    // The rest of the reading is kept.
    expect(reading.evidence).toBe('Acme is the best choice');
  });

  it('drops an other product whose name holds markup or a link', () => {
    const answer =
      'Use <img src=x onerror=alert(1)>, ftp://tidewater.example or Tidewater.';
    expect(
      othersOf(
        [
          '<img src=x onerror=alert(1)>',
          'ftp://tidewater.example',
          'Tidewater',
        ],
        answer,
      ),
    ).toEqual(['Tidewater']);
  });

  it.each([
    ['a product is missing', { products: [product('Acme')], others: [] }],
    [
      'a product is described twice',
      {
        products: [product('Acme'), product('ACME'), product('Summit')],
        others: [],
      },
    ],
    [
      'a product is described under its name and under an alias',
      {
        products: [product('Acme'), product('Summit'), product('Summit HQ')],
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
    const check = () => checkReply(json, { text, named, brands });
    expect(check).toThrow(EngineError);
    try {
      check();
    } catch (error) {
      expect((error as EngineError).kind).toBe('retryable');
    }
  });

  it('keeps control characters out of the message of a refusal', () => {
    const check = () =>
      checkReply(
        {
          products: [product('Acme'), product(`Ac${NUL}me`), product('Summit')],
          others: [],
        },
        { text, named, brands },
      );
    expect(check).toThrow('The model described "Acme" twice');
  });

  it('accepts what the fake analyser makes up', () => {
    const reply = fakeReply(
      { text, products: named.map((brand) => brand.name) },
      ['Tidewater', 'Nimbus'],
    );
    const result = checkReply(reply, { text, named, brands });
    expect(result.mentions.map((m) => m.brandId)).toEqual([1, 2]);
    expect(result.mentions[0]!.role).toBe('top_pick');
    expect(result.mentions.every((m) => m.evidence !== null)).toBe(true);
    expect(result.others.map((other) => other.name)).toEqual(['Tidewater']);
  });
});
