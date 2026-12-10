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
});
