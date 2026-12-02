import type { BrandRow, CitationRow, MentionRow } from '@tracker/db';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  PARSER_VERSION,
  type ParseAnswer,
  type ParsedCitation,
  type ParsedMention,
  type ParserBrand,
} from './parser.ts';

describe('parser contract', () => {
  it('has a positive whole-number version', () => {
    expect(Number.isInteger(PARSER_VERSION)).toBe(true);
    expect(PARSER_VERSION).toBeGreaterThan(0);
  });

  // The checks below run in `pnpm typecheck`, not at test time. They fail
  // when the parser's types and the tables in @tracker/db stop matching.

  it('a mention is a mentions row without the columns the worker adds', () => {
    expectTypeOf<ParsedMention>().toEqualTypeOf<
      Omit<MentionRow, 'id' | 'responseId' | 'parserVersion'>
    >();
  });

  it('a citation is a citations row without the columns the worker adds', () => {
    expectTypeOf<ParsedCitation>().toEqualTypeOf<
      Omit<CitationRow, 'id' | 'responseId'>
    >();
  });

  it('a brands row can be passed to the parser as it is', () => {
    expectTypeOf<BrandRow>().toExtend<ParserBrand>();
  });

  it('can be implemented as a plain function', () => {
    const parseNothing: ParseAnswer = () => ({ mentions: [], citations: [] });

    expect(parseNothing({ text: '', citations: [], brands: [] })).toEqual({
      mentions: [],
      citations: [],
    });
  });
});
