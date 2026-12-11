// Promotion: a product the answers keep naming becomes a tracked brand by
// itself. The model stage lists, for every answer, the products it names that
// the project does not track. When enough recent answers name one of them, it
// is added to `brands`, with a `promotions` row that records what the step
// saw, and from then on the parser counts it like any other brand.
//
// The rule counts a product, not a spelling. The readings write one product
// in several ways ("Goodie", "Goodie AI", "Goodie.ai"), so a name is counted
// in every answer that lists it or lists a longer name that holds it as whole
// words. The short name is the one that is added, and the parser then finds
// it inside the longer ones.
//
// A product that meets the rule is still left for a person, and reported as
// blocked, when adding it would count the same words twice or count an
// ordinary word: its name shares whole words with a tracked brand or with
// another product of the run, it touches a name on the ignore list, or the
// parser finds it in far more answers than list it.
//
// What a person decides, through the seed file: the products that must never
// be promoted (`ignored_products`), and a promoted brand's details, which the
// file can take over by listing the brand.

import {
  analyses,
  brands,
  citations,
  ignoredProducts,
  otherProducts,
  projects,
  promotions,
  responses,
  runs,
  type Database,
} from '@tracker/db';
import { and, asc, eq, gte, sql } from 'drizzle-orm';
import type { ParserBrand } from '../contracts/parser.ts';
import { parseAnswer } from '../parser/parse.ts';
import { nameKey } from './check.ts';

/** A product is promoted when at least this share of the answers names it. */
export const PROMOTE_MIN_SHARE = 0.03;
/**
 * And at least this many answers name it. With few answers stored, 3% is a
 * handful, and a handful is not a pattern.
 */
export const PROMOTE_MIN_ANSWERS = 10;
/** The answers looked at: those of runs in the last this many days. */
export const PROMOTE_WINDOW_DAYS = 14;
/**
 * The most brands one run adds. A model that starts listing things that are
 * not products must not fill the brand list in one night; the rest wait for
 * the next run.
 */
export const PROMOTE_MAX_PER_RUN = 5;
/**
 * A name is not added when the parser finds it in this many times the answers
 * whose reading lists it, or more. Such a name is mostly an ordinary word:
 * on 11 December 2026 "Mention" was found in 27 answers and listed in 4,
 * while "Surfer", a product with several longer names, stood at 12 and 4.
 */
export const PROMOTE_MAX_FOUND_RATIO = 4;
/** The most spellings kept as aliases of a promoted brand. */
const MAX_ALIASES = 5;

export interface PromoteOptions {
  minShare?: number;
  minAnswers?: number;
  windowDays?: number;
  maxPerRun?: number;
  /** Report what would be promoted and change nothing. */
  dryRun?: boolean;
  now?: () => Date;
}

/** A product that meets the rule, with the brand row it becomes. */
export interface Promotion {
  name: string;
  aliases: string[];
  caseSensitive: boolean;
  /** The product's site, when the answers cite exactly one domain of its name. */
  domain: string | null;
  /**
   * Answers in the window that name it: their reading lists it, or lists a
   * longer name that holds it as whole words. The rule uses this count.
   */
  answers: number;
  /** Of those, the answers whose reading lists it under this very name. */
  listed: number;
  /** Answers in the window that the model stage has read. */
  sample: number;
}

/**
 * A product that meets the rule but is not added, because its name clashes
 * with another name or is mostly an ordinary word. A person decides: an alias
 * or a brand in the seed file, or an entry in its ignore list.
 */
export interface BlockedProduct {
  name: string;
  /** Answers in the window that name it (the count the rule used). */
  answers: number;
  /** The name it clashes with. Empty for 'common-word'. */
  by: string;
  /**
   * Why a person must decide:
   * 'brand'       shares whole words with the tracked brand `by` (either direction, any capitals), or is the same key plus/minus a trailing "ai"
   * 'added'       the same, with a product this run added
   * 'waiting'     the same, with a product that met the rule but waits for the next run (held)
   * 'ignored'     its name holds the ignored name `by`, or is part of it (an exact ignored name stays silent)
   * 'common-word' the parser finds the name in `found` answers, at least PROMOTE_MAX_FOUND_RATIO times the answers whose reading lists it under this very name
   */
  reason: 'brand' | 'added' | 'waiting' | 'ignored' | 'common-word';
  /** Only for 'common-word': answers of the window in which the parser finds the name. */
  found?: number;
}

export interface PromoteResult {
  sample: number;
  /** Added to `brands` (or, on a dry run, what would be). */
  promoted: Promotion[];
  /** Met the rule, but over the limit of one run. */
  held: Promotion[];
  /** Met the rule, but left for a person. Most named first. */
  blocked: BlockedProduct[];
}

/**
 * What the next run would do with a product that meets the rule:
 * 'added'       add it;
 * 'held'        leave it for a later run, past the limit of one run;
 * 'brand'       leave it for a person: its name clashes with the tracked brand `by`;
 * 'product'     the same, with the product `by`, which the rule takes first;
 * 'ignored'     the same, with the ignored name `by`;
 * 'common-word' the same: the parser finds the name far more often than the readings list it.
 */
export interface RuleOutcome {
  outcome: 'added' | 'held' | 'brand' | 'product' | 'ignored' | 'common-word';
  /** The name it clashes with; null for 'added', 'held' and 'common-word'. */
  by: string | null;
}

/** Whether the parser finds one of `list` in `text`, as whole words. */
function names(text: string, list: readonly ParserBrand[]): boolean {
  return (
    list.length > 0 &&
    parseAnswer({ text, citations: [], brands: [...list] }).mentions.length > 0
  );
}

/** A name as two names are compared: one space between words, lower case. */
const flat = (text: string) =>
  text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

/** Order by UTF-16 code units: the same on every machine, capitals first. */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Written with letters that have capitals, and none of them is one. */
const isLowerCase = (text: string) =>
  text === text.toLowerCase() && text !== text.toUpperCase();

/**
 * A name and its other spellings, as they are compared with other names.
 * Whether two names are one product does not depend on their capitals, so
 * the comparison ignores them, also for a brand matched with its capitals.
 */
interface Forms {
  /** The name first, then the aliases. */
  texts: string[];
  /** The same texts through `flat`. */
  flats: string[];
  /** Their keys, without repeats. */
  keys: string[];
  /** What the parser is given to find them in another name. */
  brand: ParserBrand;
}

function formsOf(name: string, aliases: readonly string[]): Forms {
  const texts = [name, ...aliases];
  return {
    texts,
    flats: texts.map(flat),
    keys: [...new Set(texts.map(nameKey))].filter((key) => key !== ''),
    brand: {
      id: 1,
      name,
      aliases: [...aliases],
      caseSensitive: false,
      domain: null,
    },
  };
}

/**
 * Whether `text` holds a form of `inner` as whole words. The parser decides;
 * the plain search before it only saves running the parser for every pair.
 */
function textHolds(text: string, flatText: string, inner: Forms): boolean {
  return (
    inner.flats.some((form) => form !== '' && flatText.includes(form)) &&
    names(text, [inner.brand])
  );
}

/** Whether a form of `outer` holds a form of `inner`: "Acme AI" holds "Acme". */
function holds(outer: Forms, inner: Forms): boolean {
  return outer.texts.some((text, i) => textHolds(text, outer.flats[i]!, inner));
}

/**
 * Whether two names would count the same words, or are one product written
 * closed up: one holds the other as whole words, or one key is the other
 * plus "ai" ("AcmeAI" and "Acme").
 */
function clash(a: Forms, b: Forms): boolean {
  return (
    holds(a, b) ||
    holds(b, a) ||
    a.keys.some((x) => b.keys.some((y) => x === `${y}ai` || y === `${x}ai`))
  );
}

/**
 * A name made of letters only, in one word, may be an ordinary word, such as
 * "Gauge". It is matched with its capitals, so the lower-case word in a
 * sentence is not counted. The word at the start of a sentence or a heading
 * still is; PROMOTE_MAX_FOUND_RATIO is the guard against that. A name with a
 * digit, a dot, or a second word is safe to match in any case.
 */
function needsCase(name: string): boolean {
  return /^\p{L}+$/u.test(name);
}

/** Spellings that the parser would not match through `name` already. */
function aliasesOf(
  name: string,
  spellings: readonly string[],
  caseSensitive: boolean,
): string[] {
  const form = (text: string) => {
    const spaced = text.normalize('NFKC').trim().replace(/\s+/gu, ' ');
    return caseSensitive ? spaced : spaced.toLowerCase();
  };
  const seen = new Set([form(name)]);
  const kept: string[] = [];
  for (const spelling of spellings) {
    if (seen.has(form(spelling))) continue;
    seen.add(form(spelling));
    kept.push(spelling);
    if (kept.length === MAX_ALIASES) break;
  }
  return kept;
}

/** One key of the readings: a product as the model stage lists it. */
interface Listed {
  name: string;
  aliases: string[];
  caseSensitive: boolean;
  forms: Forms;
  /** Every spelling of the key, also those that are no alias. */
  spellings: { text: string; flat: string }[];
  /** The answers whose reading lists it under this key. */
  ids: Set<number>;
}

/**
 * The brand one key would become: the most common spelling is the name, and
 * the other spellings are its aliases. Null when no spelling can be a name.
 */
function listedProduct(
  bySpelling: ReadonlyMap<string, ReadonlySet<number>>,
): Listed | null {
  // Code units settle a tie, so "Gauge" comes before "gauge".
  const spellings = [...bySpelling]
    .sort(([a, x], [b, y]) => y.size - x.size || byCodeUnit(a, b))
    .map(([spelling]) => spelling);
  let name = spellings[0]!;
  if (needsCase(name) && isLowerCase(name)) {
    // "gauge" is the ordinary word. The name is a spelling with a capital;
    // without one, the product is left alone.
    const capital = spellings.find((spelling) => !isLowerCase(spelling));
    if (capital === undefined) return null;
    name = capital;
  }
  const caseSensitive = needsCase(name);
  const aliases = aliasesOf(
    name,
    spellings.filter(
      (spelling) =>
        spelling !== name && !(caseSensitive && isLowerCase(spelling)),
    ),
    caseSensitive,
  );
  return {
    name,
    aliases,
    caseSensitive,
    forms: formsOf(name, aliases),
    spellings: spellings.map((text) => ({ text, flat: flat(text) })),
    ids: new Set([...bySpelling.values()].flatMap((ids) => [...ids])),
  };
}

/**
 * How many answers name `product`: those that list it, and those that list a
 * product of `others` with a spelling that holds its name or an alias.
 */
function answersNaming(product: Listed, others: readonly Listed[]): number {
  const ids = new Set(product.ids);
  for (const other of others) {
    if (other === product) continue;
    const longer = other.spellings.some((spelling) =>
      textHolds(spelling.text, spelling.flat, product.forms),
    );
    if (longer) for (const id of other.ids) ids.add(id);
  }
  return ids.size;
}

/** A product that meets the rule. */
interface Candidate extends Listed {
  answers: number;
  listed: number;
}

/** Most answers first, then the shorter name, then code units. */
function mostNamedFirst(
  a: { name: string; answers: number },
  b: { name: string; answers: number },
): number {
  return (
    b.answers - a.answers ||
    a.name.length - b.name.length ||
    byCodeUnit(a.name, b.name)
  );
}

/** The window's read answers and the products they list, as the rule sees them. */
async function loadWindow(
  db: Database,
  projectId: number,
  opts: Pick<PromoteOptions, 'minShare' | 'minAnswers' | 'windowDays'>,
  now: Date,
) {
  const minShare = opts.minShare ?? PROMOTE_MIN_SHARE;
  const minAnswers = opts.minAnswers ?? PROMOTE_MIN_ANSWERS;
  const windowDays = opts.windowDays ?? PROMOTE_WINDOW_DAYS;
  const since = new Date(now.getTime() - windowDays * 86_400_000);

  // An answer the model stage has read, in the window.
  const read = and(
    eq(runs.projectId, projectId),
    eq(responses.status, 'ok'),
    eq(responses.parseStatus, 'parsed'),
    eq(analyses.status, 'done'),
    gte(runs.slot, since),
  );
  const [counted] = await db
    .select({ sample: sql<number>`count(*)::int` })
    .from(responses)
    .innerJoin(runs, eq(runs.id, responses.runId))
    .innerJoin(analyses, eq(analyses.responseId, responses.id))
    .where(read);
  const sample = counted?.sample ?? 0;

  // One row per answer and product. An answer holds a key once.
  const listedRows = await db
    .select({
      key: otherProducts.nameKey,
      name: otherProducts.name,
      responseId: otherProducts.responseId,
    })
    .from(otherProducts)
    .innerJoin(responses, eq(responses.id, otherProducts.responseId))
    .innerJoin(runs, eq(runs.id, responses.runId))
    .innerJoin(analyses, eq(analyses.responseId, responses.id))
    .where(read);
  const byKey = new Map<string, Map<string, Set<number>>>();
  for (const row of listedRows) {
    const bySpelling = byKey.get(row.key) ?? new Map<string, Set<number>>();
    byKey.set(row.key, bySpelling);
    const ids = bySpelling.get(row.name) ?? new Set<number>();
    bySpelling.set(row.name, ids);
    ids.add(row.responseId);
  }

  const tracked = (
    await db
      .select()
      .from(brands)
      .where(eq(brands.projectId, projectId))
      .orderBy(asc(brands.id))
  ).map((brand) => ({
    name: brand.name,
    domain: brand.domain,
    forms: formsOf(brand.name, brand.aliases),
  }));
  const ignored = (
    await db
      .select()
      .from(ignoredProducts)
      .where(eq(ignoredProducts.projectId, projectId))
      .orderBy(asc(ignoredProducts.id))
  ).map((row) => ({ name: row.name, forms: formsOf(row.name, []) }));
  const takenKeys = new Set(
    [...tracked, ...ignored].flatMap((known) => known.forms.keys),
  );

  // `open` products can be promoted, and each counts for a shorter name it
  // holds. `covered` products hold an ignored name: they do neither.
  const open: Listed[] = [];
  const covered: { product: Listed; by: string }[] = [];
  const byProductKey = new Map<string, Listed>();
  for (const [key, bySpelling] of byKey) {
    if (takenKeys.has(key)) continue;
    const product = listedProduct(bySpelling);
    if (product === null) continue;
    if (tracked.some((brand) => holds(product.forms, brand.forms))) continue;
    const cover = ignored.find((entry) => holds(product.forms, entry.forms));
    if (cover) covered.push({ product, by: cover.name });
    else open.push(product);
    byProductKey.set(key, product);
  }

  const meetsRule = (answers: number) =>
    answers >= minAnswers && answers / sample >= minShare;
  return {
    minShare,
    minAnswers,
    windowDays,
    sample,
    read,
    tracked,
    ignored,
    open,
    covered,
    byProductKey,
    meetsRule,
  };
}

type Window = Awaited<ReturnType<typeof loadWindow>>;

/** Where the untracked products stand against the rule right now. */
export interface WindowStanding {
  minShare: number;
  minAnswers: number;
  windowDays: number;
  /** Answers of the window that the model stage has read. */
  sample: number;
  /** The answers a product needs to be added: both thresholds together. */
  line: number;
  /** The most products one run adds. */
  maxPerRun: number;
  /**
   * The answers of the window that name the product with this name key,
   * counted as the rule counts them: also under a longer name that holds
   * it. Null for a key the rule leaves out, or that no answer of the window
   * lists.
   */
  answersOf(key: string): number | null;
  /**
   * What the next run would do with the product with this name key, from a
   * dry run of the rule on the same window. Null for a product under the line.
   */
  outcomeOf(key: string): RuleOutcome | null;
}

/**
 * The rule's numbers, the count of each untracked product, and what the next
 * run would do with each product that meets the rule, without changing
 * anything. The dashboard shows a product's distance from the line with it.
 */
export async function windowStanding(
  db: Database,
  projectId: number,
  opts: Pick<
    PromoteOptions,
    'minShare' | 'minAnswers' | 'windowDays' | 'maxPerRun' | 'now'
  > = {},
): Promise<WindowStanding> {
  const now = (opts.now ?? (() => new Date()))();
  const window = await loadWindow(db, projectId, opts, now);
  const everyProduct = [
    ...window.open,
    ...window.covered.map((entry) => entry.product),
  ];
  const isOpen = new Set(window.open);

  // The fewest answers that meet the rule, found with the rule's own test,
  // so the line and the rule never differ by a rounding.
  let line = Math.max(
    window.minAnswers,
    Math.floor(window.minShare * window.sample),
  );
  while (!window.meetsRule(line)) line += 1;

  const next = await promoteFrom(
    db,
    projectId,
    window,
    { ...opts, dryRun: true },
    now,
  );
  const outcomes = new Map<string, RuleOutcome>();
  for (const product of next.promoted) {
    outcomes.set(nameKey(product.name), { outcome: 'added', by: null });
  }
  for (const product of next.held) {
    outcomes.set(nameKey(product.name), { outcome: 'held', by: null });
  }
  for (const product of next.blocked) {
    outcomes.set(nameKey(product.name), {
      outcome:
        product.reason === 'added' || product.reason === 'waiting'
          ? 'product'
          : product.reason,
      by: product.by === '' ? null : product.by,
    });
  }

  return {
    minShare: window.minShare,
    minAnswers: window.minAnswers,
    windowDays: window.windowDays,
    sample: window.sample,
    line,
    maxPerRun: opts.maxPerRun ?? PROMOTE_MAX_PER_RUN,
    outcomeOf: (key) => outcomes.get(key) ?? null,
    answersOf(key) {
      const product = window.byProductKey.get(key);
      if (product === undefined) return null;
      return answersNaming(
        product,
        isOpen.has(product) ? window.open : everyProduct,
      );
    },
  };
}

/**
 * Finds the untracked products of one project that meet the rule and adds
 * them as brands.
 *
 * Counted are the answers of runs in the window that the model stage has
 * read. Left out without a word:
 * - a product on the project's ignore list;
 * - a product in whose name, or alias, the parser finds a tracked brand, in
 *   any capitals (a reading made before that brand was tracked can still
 *   list it);
 * - a one-word name that the readings write in lower case only.
 *
 * Every other product is counted in the answers that list it or a longer
 * name that holds it. A longer name that holds an ignored name gives its
 * answers to no other product.
 *
 * A product that meets the rule is reported as blocked, and not added, when
 * its name or an alias
 * - holds an ignored name, or is part of one;
 * - is part of a tracked brand's name, or is that brand's key with or
 *   without a trailing "ai";
 * - clashes in the same way with a product accepted before it. The order is:
 *   most answers first, then the shorter name, so the short form of a product
 *   comes before its long forms;
 * - or is found by the parser in PROMOTE_MAX_FOUND_RATIO times the answers
 *   that list it. Such a name does not stand in the way of a longer one.
 *
 * The caller parses the stored answers again afterwards
 * (`reparseForNewBrands`), so the new brand has its history.
 */
export async function promoteProducts(
  db: Database,
  projectId: number,
  opts: PromoteOptions = {},
): Promise<PromoteResult> {
  const now = (opts.now ?? (() => new Date()))();
  const window = await loadWindow(db, projectId, opts, now);
  return promoteFrom(db, projectId, window, opts, now);
}

/** The rule on a window already loaded. */
async function promoteFrom(
  db: Database,
  projectId: number,
  window: Window,
  opts: PromoteOptions,
  now: Date,
): Promise<PromoteResult> {
  const maxPerRun = opts.maxPerRun ?? PROMOTE_MAX_PER_RUN;
  const { sample, read, tracked, ignored, open, covered, meetsRule } = window;
  if (sample === 0) return { sample, promoted: [], held: [], blocked: [] };

  const blocked: BlockedProduct[] = [];

  // A covered product is counted as if it could be promoted, so that a
  // tracker named after an ignored assistant is at least seen.
  const everyProduct = [...open, ...covered.map((entry) => entry.product)];
  for (const { product, by } of covered) {
    const answers = answersNaming(product, everyProduct);
    if (meetsRule(answers)) {
      blocked.push({ name: product.name, answers, by, reason: 'ignored' });
    }
  }

  const candidates: Candidate[] = open
    .map((product) => ({
      ...product,
      answers: answersNaming(product, open),
      listed: product.ids.size,
    }))
    .filter((product) => meetsRule(product.answers))
    .sort(mostNamedFirst);

  // The clashes that do not depend on the other candidates.
  const possible: Candidate[] = [];
  for (const candidate of candidates) {
    const { name, answers } = candidate;
    const entry = ignored.find((row) => holds(row.forms, candidate.forms));
    if (entry) {
      blocked.push({ name, answers, by: entry.name, reason: 'ignored' });
      continue;
    }
    const brand = tracked.find((row) => clash(row.forms, candidate.forms));
    if (brand) {
      blocked.push({ name, answers, by: brand.name, reason: 'brand' });
      continue;
    }
    possible.push(candidate);
  }

  // In how many answers the parser would find each candidate as a brand.
  // Every answer of the window is parsed once, with all of them.
  const found = new Map<Candidate, number>();
  if (possible.length > 0) {
    const asBrands: ParserBrand[] = possible.map((candidate, index) => ({
      id: index,
      name: candidate.name,
      aliases: candidate.aliases,
      caseSensitive: candidate.caseSensitive,
      domain: null,
    }));
    const answerRows = await db
      .select({ text: responses.answerText })
      .from(responses)
      .innerJoin(runs, eq(runs.id, responses.runId))
      .innerJoin(analyses, eq(analyses.responseId, responses.id))
      .where(read);
    for (const { text } of answerRows) {
      const parsed = parseAnswer({
        text: text ?? '',
        citations: [],
        brands: asBrands,
      });
      for (const mention of parsed.mentions) {
        const candidate = possible[mention.brandId]!;
        found.set(candidate, (found.get(candidate) ?? 0) + 1);
      }
    }
  }

  // Two brands must not share words. A candidate is blocked when one
  // accepted before it holds its name ("Acme" under "Acme AI"), is held by
  // it ("Acme AI" after "Acme"), or is the same name closed up with "AI".
  const accepted: Candidate[] = [];
  const clashes: { candidate: Candidate; holder: Candidate }[] = [];
  for (const candidate of possible) {
    const holder = accepted.find((other) =>
      clash(other.forms, candidate.forms),
    );
    if (holder) {
      clashes.push({ candidate, holder });
      continue;
    }
    // A name the answers mostly use as a word is refused, and not accepted,
    // so a longer name after it is still judged on its own count.
    const foundIn = found.get(candidate) ?? 0;
    if (foundIn >= PROMOTE_MAX_FOUND_RATIO * candidate.listed) {
      blocked.push({
        name: candidate.name,
        answers: candidate.answers,
        by: '',
        reason: 'common-word',
        found: foundIn,
      });
      continue;
    }
    accepted.push(candidate);
  }

  // A product's site, when the answers cite it: the one domain whose name,
  // or whose first label, is the product's key ("keyword.com", "trakkr.ai").
  const cited =
    accepted.length === 0
      ? []
      : await db
          .selectDistinct({ domain: citations.domain })
          .from(citations)
          .innerJoin(responses, eq(responses.id, citations.responseId))
          .innerJoin(runs, eq(runs.id, responses.runId))
          .where(eq(runs.projectId, projectId));
  const takenDomains = new Set(tracked.map((brand) => brand.domain));
  const domainOf = (product: Candidate): string | null => {
    const key = nameKey(product.name);
    const matches = cited
      .map((row) => row.domain)
      .filter(
        (domain) =>
          !takenDomains.has(domain) &&
          (nameKey(domain) === key ||
            nameKey(domain.split('.')[0] ?? '') === key),
      );
    if (matches.length !== 1) return null;
    // A site belongs to one brand: the most named product keeps it.
    takenDomains.add(matches[0]!);
    return matches[0]!;
  };

  const all: Promotion[] = accepted.map((product) => ({
    name: product.name,
    aliases: product.aliases,
    caseSensitive: product.caseSensitive,
    domain: domainOf(product),
    answers: product.answers,
    listed: product.listed,
    sample,
  }));
  let promoted = all.slice(0, maxPerRun);
  const held = all.slice(maxPerRun);
  const added = new Set(promoted.map((product) => product.name));
  // A brand of this name exists, but this run did not add it.
  const skipped = new Set<string>();

  if (!opts.dryRun && promoted.length > 0) {
    const inserted = await db.transaction(async (tx) => {
      // A parse reads the brand list under a share lock on the project's
      // row. This lock waits for the parses under way, and holds back new
      // ones until the brands are committed.
      await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, projectId))
        .for('no key update');
      const rows = await tx
        .insert(brands)
        .values(
          promoted.map((product) => ({
            projectId,
            name: product.name,
            aliases: product.aliases,
            domain: product.domain,
            caseSensitive: product.caseSensitive,
            // Taken after the lock is held, so it is later than the
            // `parsed_at` of every answer parsed without these brands.
            createdAt: sql`clock_timestamp()`,
          })),
        )
        // A brand of that exact name was added meanwhile: it stays as it is,
        // and gets no promotion row.
        .onConflictDoNothing({ target: [brands.projectId, brands.name] })
        .returning({ id: brands.id, name: brands.name });
      if (rows.length > 0) {
        const byName = new Map(
          promoted.map((product) => [product.name, product]),
        );
        await tx.insert(promotions).values(
          rows.map((brand) => ({
            brandId: brand.id,
            answers: byName.get(brand.name)!.answers,
            sample: byName.get(brand.name)!.sample,
            promotedAt: now,
          })),
        );
      }
      return new Set(rows.map((brand) => brand.name));
    });
    for (const product of promoted) {
      if (inserted.has(product.name)) continue;
      added.delete(product.name);
      skipped.add(product.name);
    }
    promoted = promoted.filter((product) => inserted.has(product.name));
  }

  for (const { candidate, holder } of clashes) {
    blocked.push({
      name: candidate.name,
      answers: candidate.answers,
      by: holder.name,
      reason: added.has(holder.name)
        ? 'added'
        : skipped.has(holder.name)
          ? 'brand'
          : 'waiting',
    });
  }
  blocked.sort(mostNamedFirst);
  return { sample, promoted, held, blocked };
}
