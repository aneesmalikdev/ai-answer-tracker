// The answer parser: finds the tracked brands an answer names and the sources
// it cites. A pure function: no network call, no LLM, no clock.
//
// Rules for mentions:
// - The text is normalised to Unicode NFKC first, so full-width letters and
//   non-breaking spaces match their plain forms. Offsets point into that
//   normalised text.
// - A brand's name and aliases match as whole words: `Profound` does not match
//   inside `Profoundly`. The capitals must match only for a brand flagged
//   `caseSensitive`. Spaces inside a name match any run of white space.
// - A match inside a URL (`https://…` or `www.…`) is not a mention. Neither is
//   a markdown link whose text is only a domain, `[example.com](https://…)`,
//   which is how OpenAI marks a source inside its answers. A bare domain in a
//   sentence, such as "example.ai is a tool", is a mention, because several
//   products are written that way.
// - Two matches of one brand that overlap, such as `Peec` inside `Peec AI`,
//   count once.
//
// Rules for citations:
// - `domain` is the registrable domain of the URL: `docs.example.co.uk` gives
//   `example.co.uk`. The public suffix list comes from the `tldts` package.
// - Gemini's URLs are Google redirect links and its titles are the source's
//   domain, so for those links the domain is read from the title.
// - A citation belongs to a brand when its domain equals the brand's domain.

import { getDomain } from 'tldts';
import type { EngineCitation } from '../contracts/engine.ts';
import type {
  ParseAnswer,
  ParsedCitation,
  ParsedMention,
  ParserBrand,
} from '../contracts/parser.ts';

/** About how long a snippet may be, in characters. */
export const SNIPPET_MAX_LENGTH = 300;
/** In a cut snippet, how much text is kept before the brand's name. */
const SNIPPET_LEAD = 100;

/** The host of the redirect links Gemini returns instead of source URLs. */
const GOOGLE_REDIRECT_HOST = 'vertexaisearch.cloud.google.com';

const LETTER_OR_DIGIT = String.raw`[\p{L}\p{N}]`;
/** A link whose text is only a domain, then a URL with a scheme or `www.` */
const URL_PATTERN =
  /\[[\w-]+(?:\.[\w-]+)+\]\([^)\s]*\)|\bhttps?:\/\/[^\s<>)\]]+|\bwww\.[^\s<>)\]]+/giu;
/** The end of a sentence or of a line. */
const BREAK_PATTERN = /[.!?]+(?=\s)|\n/gu;

interface Span {
  start: number;
  end: number;
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** A pattern that matches one name as a whole word, or null for an empty name. */
function namePattern(name: string, caseSensitive: boolean): RegExp | null {
  const words = name.normalize('NFKC').trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return null;
  const body = words.map(escapeRegExp).join(String.raw`\s+`);
  return new RegExp(
    `(?<!${LETTER_OR_DIGIT})${body}(?!${LETTER_OR_DIGIT})`,
    caseSensitive ? 'gu' : 'giu',
  );
}

function spansOf(pattern: RegExp, text: string): Span[] {
  return [...text.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** Every place one brand is named, outside URLs, with overlaps counted once. */
function brandSpans(text: string, brand: ParserBrand, urls: Span[]): Span[] {
  const found = [brand.name, ...brand.aliases]
    .flatMap((name) => {
      const pattern = namePattern(name, brand.caseSensitive);
      return pattern ? spansOf(pattern, text) : [];
    })
    .filter(
      (span) =>
        !urls.some((url) => span.start >= url.start && span.end <= url.end),
    )
    // Earliest first; at the same start, the longest first.
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const kept: Span[] = [];
  for (const span of found) {
    const last = kept.at(-1);
    if (!last || span.start >= last.end) kept.push(span);
  }
  return kept;
}

/** The sentence around a match, cut to about SNIPPET_MAX_LENGTH characters. */
function snippetAround(text: string, match: Span): string {
  let from = 0;
  let to = text.length;
  for (const found of text.matchAll(BREAK_PATTERN)) {
    const end = found.index + found[0].length;
    if (end <= match.start) from = end;
    else if (found.index >= match.end) {
      // Keep the sentence's own full stop, but not a line break.
      to = found[0] === '\n' ? found.index : end;
      break;
    }
  }

  // Trim, keeping track of where the sentence starts in the text.
  const raw = text.slice(from, to);
  const start = from + (raw.length - raw.trimStart().length);
  const sentence = raw.trim();
  if (sentence.length <= SNIPPET_MAX_LENGTH) return sentence;

  // A long sentence: keep the name in view, with a little text before it.
  const nameAt = match.start - start;
  const cutFrom = Math.max(0, nameAt - SNIPPET_LEAD);
  const cut = sentence.slice(cutFrom, cutFrom + SNIPPET_MAX_LENGTH).trim();
  return (
    (cutFrom > 0 ? '…' : '') +
    cut +
    (cutFrom + SNIPPET_MAX_LENGTH < sentence.length ? '…' : '')
  );
}

/** The registrable domain of a citation, lower case. Empty when it has none. */
function citationDomain(citation: EngineCitation): string {
  let host = '';
  try {
    host = new URL(citation.url).hostname.toLowerCase();
  } catch {
    // Not a URL. The citation is kept, with no domain.
  }
  if (host === GOOGLE_REDIRECT_HOST && citation.title) {
    const fromTitle = getDomain(citation.title.trim().toLowerCase());
    if (fromTitle) return fromTitle;
  }
  return getDomain(host) ?? host;
}

export const parseAnswer: ParseAnswer = ({ text, citations, brands }) => {
  const normalised = text.normalize('NFKC');
  const urls = spansOf(URL_PATTERN, normalised);

  const brandByDomain = new Map<string, number>();
  for (const brand of brands) {
    if (!brand.domain) continue;
    const domain = brand.domain.toLowerCase();
    brandByDomain.set(getDomain(domain) ?? domain, brand.id);
  }

  const parsedCitations: ParsedCitation[] = citations.map((citation, i) => {
    const domain = citationDomain(citation);
    return {
      position: i + 1,
      url: citation.url,
      domain,
      title: citation.title ?? null,
      brandId: brandByDomain.get(domain) ?? null,
    };
  });
  const citedBrands = new Set(parsedCitations.map((c) => c.brandId));

  const mentions: ParsedMention[] = brands
    .flatMap((brand) => {
      const spans = brandSpans(normalised, brand, urls);
      const first = spans[0];
      return first ? [{ brand, first, occurrences: spans.length }] : [];
    })
    // Ranked by where each brand is first named; the id settles a tie.
    .sort((a, b) => a.first.start - b.first.start || a.brand.id - b.brand.id)
    .map(({ brand, first, occurrences }, i) => ({
      brandId: brand.id,
      position: i + 1,
      firstOffset: first.start,
      occurrences,
      snippet: snippetAround(normalised, first),
      cited: citedBrands.has(brand.id),
    }));

  return { mentions, citations: parsedCitations };
};
