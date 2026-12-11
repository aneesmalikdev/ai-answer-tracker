import { describe, expect, it } from 'vitest';
import { highlight } from './highlight.ts';

const acme = {
  brandId: 1,
  name: 'Acme AI',
  aliases: ['Acme'],
  caseSensitive: false,
};
const bold = { brandId: 2, name: 'Bold', aliases: [], caseSensitive: true };

describe('highlight', () => {
  it('marks every place a brand is named, by name or alias', () => {
    expect(highlight('Try Acme AI. acme is good.', [acme])).toEqual([
      { text: 'Try ' },
      { text: 'Acme AI', brandId: 1 },
      { text: '. ' },
      { text: 'acme', brandId: 1 },
      { text: ' is good.' },
    ]);
  });

  it('matches whole words only', () => {
    expect(highlight('Acmes and MyAcme', [acme])).toEqual([
      { text: 'Acmes and MyAcme' },
    ]);
  });

  it('respects a case-sensitive brand', () => {
    expect(highlight('a bold claim by Bold', [bold])).toEqual([
      { text: 'a bold claim by ' },
      { text: 'Bold', brandId: 2 },
    ]);
  });

  it('leaves URLs and domain-only links alone', () => {
    const text =
      'See https://acme.com/acme and ([acme.com](https://x.y/acme)).';

    expect(highlight(text, [acme])).toEqual([{ text }]);
  });

  it('keeps the brands apart', () => {
    expect(highlight('Acme or Bold', [acme, bold])).toEqual([
      { text: 'Acme', brandId: 1 },
      { text: ' or ' },
      { text: 'Bold', brandId: 2 },
    ]);
  });

  it('gives back the whole answer when no brand is named', () => {
    expect(highlight('Nothing here.', [acme])).toEqual([
      { text: 'Nothing here.' },
    ]);
    expect(highlight('', [acme])).toEqual([]);
  });

  it('gives back the answer as it is stored, not as the parser read it', () => {
    // Full-width letters, a no-break space, a ligature, and a trade mark sign
    // all change under NFKC; the parser finds "Acme AI" in the changed text.
    const text = 'Try \uFF21cme\u00A0AI, the \uFB01rst\u2122.\nThen Bold.';

    const segments = highlight(text, [acme, bold]);

    expect(segments).toEqual([
      { text: 'Try ' },
      { text: '\uFF21cme\u00A0AI', brandId: 1 },
      { text: ', the \uFB01rst\u2122.\nThen ' },
      { text: 'Bold', brandId: 2 },
      { text: '.' },
    ]);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
  });

  it('keeps a whole stored character when a name ends inside it', () => {
    // "\u00BD" is one stored character that the parser reads as "1\u20442".
    const x1 = { brandId: 3, name: 'X1', aliases: [], caseSensitive: false };

    expect(highlight('Use X\u00BD now', [x1])).toEqual([
      { text: 'Use ' },
      { text: 'X\u00BD', brandId: 3 },
      { text: ' now' },
    ]);
  });

  it('falls back to the text the parser read when the two cannot be lined up', () => {
    // Hangul letters join across pieces under NFKC.
    const text = 'Acme \u1100\u1161';

    const segments = highlight(text, [acme]);

    expect(segments).toEqual([
      { text: 'Acme', brandId: 1 },
      { text: ' \uAC00' },
    ]);
  });
});
