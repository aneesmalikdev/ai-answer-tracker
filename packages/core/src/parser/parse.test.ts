import { describe, expect, it } from 'vitest';
import type { ParserBrand } from '../contracts/parser.ts';
import { parseAnswer, SNIPPET_MAX_LENGTH } from './parse.ts';

// Invented brands, one of each kind the parser has to handle.
const acme: ParserBrand = {
  id: 1,
  name: 'Acme AI',
  aliases: ['Acme', 'Acme.ai'],
  domain: 'acme.example',
  caseSensitive: false,
};
/** A name that is also an ordinary word. */
const summit: ParserBrand = {
  id: 2,
  name: 'Summit',
  aliases: [],
  domain: 'getsummit.example',
  caseSensitive: true,
};
const northwind: ParserBrand = {
  id: 3,
  name: 'NorthwindHQ',
  aliases: ['Northwind HQ'],
  domain: null,
  caseSensitive: false,
};
const brands = [acme, summit, northwind];

const parse = (
  text: string,
  citations: { url: string; title?: string }[] = [],
) => parseAnswer({ text, citations, brands });
const mentioned = (text: string) => parse(text).mentions.map((m) => m.brandId);

describe('mentions', () => {
  it('finds no mention in an answer that names no tracked brand', () => {
    expect(parse('There is no single best tool for everyone.')).toEqual({
      mentions: [],
      citations: [],
    });
  });

  it('finds no mention in an empty answer', () => {
    expect(parse('').mentions).toEqual([]);
  });

  it('finds a brand by its name, whatever the capitals', () => {
    expect(mentioned('Many teams start with acme ai.')).toEqual([1]);
    expect(mentioned('Many teams start with ACME AI.')).toEqual([1]);
  });

  it('finds a brand by an alias', () => {
    expect(mentioned('Northwind HQ is the usual pick.')).toEqual([3]);
  });

  it('does not find a brand inside a longer word', () => {
    expect(mentioned('The acmeology of tooling is a summitry.')).toEqual([]);
    expect(mentioned('Try MyAcme or Acme2 instead.')).toEqual([]);
  });

  it('matches a case-sensitive brand only with its exact capitals', () => {
    expect(mentioned('Summit tracks prompts daily.')).toEqual([2]);
    expect(mentioned('The summit of the market is crowded.')).toEqual([]);
    expect(mentioned('SUMMIT is loud.')).toEqual([]);
  });

  it('does not count a brand that appears only in a URL', () => {
    expect(mentioned('Read https://acme.example/pricing for details.')).toEqual(
      [],
    );
    expect(mentioned('Read www.acme.example/pricing for details.')).toEqual([]);
  });

  it('does not count a link whose text is only a domain', () => {
    expect(
      mentioned(
        'It suits large teams. ([acme.ai](https://www.acme.ai/blog/tools))',
      ),
    ).toEqual([]);
  });

  it('counts the text of a link that names the brand', () => {
    expect(mentioned('Try [Acme AI](https://acme.example) first.')).toEqual([
      1,
    ]);
  });

  it('counts a bare domain in a sentence when it is an alias', () => {
    expect(mentioned('Acme.ai is a focused tracker.')).toEqual([1]);
  });

  it('finds brands inside markdown formatting', () => {
    const text = [
      '| Tool | Best for |',
      '| :--- | :--- |',
      '| **Summit** | Enterprise teams |',
      '| **Acme AI** | Agencies |',
    ].join('\n');
    expect(mentioned(text)).toEqual([2, 1]);
  });

  it('ranks brands in a numbered list by where each is first named', () => {
    const text =
      '1. NorthwindHQ\n2. Acme AI\n3. Summit\n\nAcme AI is cheapest.';
    expect(parse(text).mentions).toMatchObject([
      { brandId: 3, position: 1 },
      { brandId: 1, position: 2, occurrences: 2 },
      { brandId: 2, position: 3 },
    ]);
  });

  it('counts every time a brand is named', () => {
    const text = 'Acme is fast. Acme is cheap. Some say Acme AI is best.';
    expect(parse(text).mentions).toMatchObject([
      { brandId: 1, occurrences: 3, firstOffset: 0 },
    ]);
  });

  it('counts overlapping names of one brand once', () => {
    // `Acme AI`, `Acme`, and `Acme.ai` all match in the same two places.
    expect(parse('Acme AI or Acme.ai?').mentions[0]?.occurrences).toBe(2);
  });

  it('matches a name across a line break or several spaces', () => {
    expect(mentioned('Consider Acme\nAI and Northwind   HQ.')).toEqual([1, 3]);
  });

  it('matches full-width letters and non-breaking spaces', () => {
    expect(mentioned('Ａｃｍｅ AI is popular.')).toEqual([1]);
  });

  it('gives the offset in the normalised text', () => {
    const text = 'ﬁrst, try Summit.'; // The ligature becomes two letters.
    const [mention] = parse(text).mentions;
    const normalised = text.normalize('NFKC');
    expect(normalised.slice(mention!.firstOffset)).toMatch(/^Summit/);
  });

  it('finds a brand next to punctuation', () => {
    expect(
      mentioned('Options: (Summit), "Acme AI", NorthwindHQ’s tool.'),
    ).toEqual([2, 1, 3]);
  });
});

describe('snippets', () => {
  it('is the sentence that holds the first mention', () => {
    const text =
      'There are many tools. Acme AI tracks prompts daily! Others do less.';
    expect(parse(text).mentions[0]?.snippet).toBe(
      'Acme AI tracks prompts daily!',
    );
  });

  it('stops at a line break', () => {
    const text = '## Tools\n- Summit: for enterprises\n- Acme AI: for agencies';
    expect(parse(text).mentions.map((m) => m.snippet)).toEqual([
      '- Summit: for enterprises',
      '- Acme AI: for agencies',
    ]);
  });

  it('does not end a sentence at the dot inside a name', () => {
    expect(parse('I like Acme.ai a lot. Really.').mentions[0]?.snippet).toBe(
      'I like Acme.ai a lot.',
    );
  });

  it('cuts a long sentence and keeps the name in view', () => {
    const text = `${'word '.repeat(200)}Summit ${'more '.repeat(200)}`;
    const snippet = parse(text).mentions[0]!.snippet;

    expect(snippet).toContain('Summit');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet.length).toBeLessThanOrEqual(SNIPPET_MAX_LENGTH + 2);
  });

  it('cuts only the end when the name is near the start', () => {
    const snippet = parse(`Summit ${'more '.repeat(200)}`).mentions[0]!.snippet;

    expect(snippet.startsWith('Summit')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
  });
});

describe('citations', () => {
  it('keeps the order and gives each source its registrable domain', () => {
    const { citations } = parse('No brands here.', [
      { url: 'https://blog.reviews.example.co.uk/best-tools', title: 'Best' },
      { url: 'https://www.acme.example/pricing?utm_source=x' },
    ]);

    expect(citations).toEqual([
      {
        position: 1,
        url: 'https://blog.reviews.example.co.uk/best-tools',
        domain: 'example.co.uk',
        title: 'Best',
        brandId: null,
      },
      {
        position: 2,
        url: 'https://www.acme.example/pricing?utm_source=x',
        domain: 'acme.example',
        title: null,
        brandId: 1,
      },
    ]);
  });

  it('marks a mentioned brand as cited when a source is on its domain', () => {
    const { mentions } = parse('Acme AI and Summit are both fine.', [
      { url: 'https://docs.acme.example/start' },
    ]);

    expect(mentions).toMatchObject([
      { brandId: 1, cited: true },
      { brandId: 2, cited: false },
    ]);
  });

  it('gives no mention to a brand that is only cited', () => {
    const { mentions, citations } = parse('Several tools exist.', [
      { url: 'https://getsummit.example/' },
    ]);

    expect(mentions).toEqual([]);
    expect(citations[0]?.brandId).toBe(2);
  });

  it("reads the domain of Gemini's redirect links from the title", () => {
    const { citations } = parse('Several tools exist.', [
      {
        url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbC123',
        title: 'acme.example',
      },
      {
        url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/XyZ789',
        title: 'A page title, not a domain',
      },
    ]);

    expect(citations.map((c) => [c.domain, c.brandId])).toEqual([
      ['acme.example', 1],
      ['google.com', null],
    ]);
  });

  it('keeps a citation whose URL cannot be read, with no domain', () => {
    expect(parse('Text.', [{ url: 'not a url' }]).citations).toEqual([
      { position: 1, url: 'not a url', domain: '', title: null, brandId: null },
    ]);
  });

  it('matches a brand domain written with capitals or a subdomain', () => {
    const { citations } = parseAnswer({
      text: 'Text.',
      citations: [{ url: 'https://HELP.Acme.Example/faq' }],
      brands: [{ ...acme, domain: 'app.Acme.example' }],
    });

    expect(citations[0]).toMatchObject({ domain: 'acme.example', brandId: 1 });
  });
});
