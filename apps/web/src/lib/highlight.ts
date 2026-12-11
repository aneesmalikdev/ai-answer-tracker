// Splits an answer into plain text and the places a tracked brand is named, so
// the page of one answer can mark them. It follows the parser's rules
// (packages/core/src/parser/parse.ts): whole words only, any capitals unless
// the brand is case-sensitive, and nothing inside a URL. The parser reads the
// answer normalised to NFKC, so the names are found in that text and the cuts
// are then carried back to the answer as it is stored.

import type { ResponseMention } from '@tracker/core';

export interface Segment {
  text: string;
  /** Set when the text is a brand's name. */
  brandId?: number;
}

type Brand = Pick<
  ResponseMention,
  'brandId' | 'name' | 'aliases' | 'caseSensitive'
>;

interface Span {
  start: number;
  end: number;
  brandId: number;
}

const LETTER_OR_DIGIT = String.raw`[\p{L}\p{N}]`;
/** A link whose text is only a domain, then a URL with a scheme or `www.` */
const URL_PATTERN =
  /\[[\w-]+(?:\.[\w-]+)+\]\([^)\s]*\)|\bhttps?:\/\/[^\s<>)\]]+|\bwww\.[^\s<>)\]]+/giu;

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

function namePattern(name: string, caseSensitive: boolean): RegExp | null {
  const words = name.normalize('NFKC').trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return null;
  const body = words.map(escapeRegExp).join(String.raw`\s+`);
  return new RegExp(
    `(?<!${LETTER_OR_DIGIT})${body}(?!${LETTER_OR_DIGIT})`,
    caseSensitive ? 'gu' : 'giu',
  );
}

/**
 * For each character of the NFKC text, where the piece of the stored answer
 * that produced it starts and ends. The answer is normalised piece by piece (a
 * character with its combining marks); when the pieces do not add up to the
 * whole normalised text, there is no safe way back and the result is null.
 */
function storedOffsets(
  answer: string,
  text: string,
): { starts: number[]; ends: number[] } | null {
  const starts: number[] = [];
  const ends: number[] = [];
  let built = '';
  for (const piece of answer.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const normalised = piece[0].normalize('NFKC');
    for (let i = 0; i < normalised.length; i++) {
      starts.push(piece.index);
      ends.push(piece.index + piece[0].length);
    }
    built += normalised;
  }
  return built === text ? { starts, ends } : null;
}

/**
 * The answer cut into segments, in order. Joined, the segments give back the
 * answer exactly as it is stored. Only when the stored text cannot be lined up
 * with the text the parser read do they give back that text, normalised to
 * NFKC.
 */
export function highlight(answer: string, brands: Brand[]): Segment[] {
  const text = answer.normalize('NFKC');
  const urls = [...text.matchAll(URL_PATTERN)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));

  const found: Span[] = brands
    .flatMap((brand) =>
      [brand.name, ...brand.aliases].flatMap((name) => {
        const pattern = namePattern(name, brand.caseSensitive);
        return pattern
          ? [...text.matchAll(pattern)].map((match) => ({
              start: match.index,
              end: match.index + match[0].length,
              brandId: brand.brandId,
            }))
          : [];
      }),
    )
    .filter(
      (span) =>
        !urls.some((url) => span.start >= url.start && span.end <= url.end),
    )
    // Earliest first; at the same start, the longest first.
    .sort((a, b) => a.start - b.start || b.end - a.end);

  // The same spans in the stored answer, when it differs from what was read.
  const offsets = answer === text ? null : storedOffsets(answer, text);
  const shown = offsets ? answer : text;
  const spans = offsets
    ? found.map((span) => ({
        start: offsets.starts[span.start] ?? answer.length,
        end: offsets.ends[span.end - 1] ?? answer.length,
        brandId: span.brandId,
      }))
    : found;

  const segments: Segment[] = [];
  let at = 0;
  for (const span of spans) {
    // Overlaps an earlier match, such as "Peec" inside "Peec AI".
    if (span.start < at) continue;
    if (span.start > at) segments.push({ text: shown.slice(at, span.start) });
    segments.push({
      text: shown.slice(span.start, span.end),
      brandId: span.brandId,
    });
    at = span.end;
  }
  if (at < shown.length) segments.push({ text: shown.slice(at) });
  return segments;
}
