// The parser's side of the database: parse one stored answer and save the
// result, and find the answers that still wait to be parsed. The worker calls
// these for the `parse` and `sweep` tasks.

import {
  brands,
  citations,
  mentions,
  responses,
  runs,
  type Database,
} from '@tracker/db';
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { PARSER_VERSION } from '../contracts/parser.ts';
import type { TaskQueue } from '../contracts/queue.ts';
import { enqueueParse } from '../queue/parse-task.ts';
import { parseAnswer } from './parse.ts';

export type ParseOutcome =
  /** Mentions and citations were written. */
  | 'parsed'
  /** Already parsed at the wanted version or a later one. Nothing changed. */
  | 'already_parsed'
  /** No such answer, or it has no text to parse. Nothing changed. */
  | 'nothing_to_parse';

/**
 * Parses one answer and replaces its mentions and citations, in one
 * transaction. Safe to call twice for the same answer: the row is locked, and
 * the second call finds it parsed.
 *
 * `force` parses an answer again that this parser version has read already.
 * That is needed when the brand list changed, not the parser.
 */
export async function parseResponse(
  db: Database,
  responseId: number,
  wantedVersion: number = PARSER_VERSION,
  opts: { force?: boolean } = {},
): Promise<ParseOutcome> {
  return db.transaction(async (tx) => {
    const [answer] = await tx
      .select({
        status: responses.status,
        answerText: responses.answerText,
        citations: responses.citations,
        parseStatus: responses.parseStatus,
        parserVersion: responses.parserVersion,
        projectId: runs.projectId,
      })
      .from(responses)
      .innerJoin(runs, eq(runs.id, responses.runId))
      .where(eq(responses.id, responseId))
      // Two deliveries of one task wait here, one after the other.
      .for('update', { of: responses });

    if (!answer || answer.status !== 'ok' || answer.answerText === null) {
      return 'nothing_to_parse';
    }
    if (
      !opts.force &&
      answer.parseStatus === 'parsed' &&
      (answer.parserVersion ?? 0) >= wantedVersion
    ) {
      return 'already_parsed';
    }

    // A step that adds a brand locks the project's row first. Waiting for it
    // here means the list below holds every brand older than this parse, so
    // `reparseForNewBrands` can tell by the times which answers missed one.
    // Parses of one project share the lock and do not wait for each other.
    await tx.execute(
      sql`select 1 from projects where id = ${answer.projectId} for share`,
    );
    const projectBrands = await tx
      .select()
      .from(brands)
      .where(eq(brands.projectId, answer.projectId));
    const parsed = parseAnswer({
      text: answer.answerText,
      citations: answer.citations ?? [],
      brands: projectBrands,
    });

    await tx.delete(mentions).where(eq(mentions.responseId, responseId));
    await tx.delete(citations).where(eq(citations.responseId, responseId));
    if (parsed.mentions.length > 0) {
      await tx.insert(mentions).values(
        parsed.mentions.map((mention) => ({
          ...mention,
          responseId,
          parserVersion: PARSER_VERSION,
        })),
      );
    }
    if (parsed.citations.length > 0) {
      await tx
        .insert(citations)
        .values(parsed.citations.map((c) => ({ ...c, responseId })));
    }
    await tx
      .update(responses)
      .set({
        parseStatus: 'parsed',
        parserVersion: PARSER_VERSION,
        parsedAt: sql`now()`,
        // The wait for the parser is measured to the first time only. The
        // right side reads the row as it was: an answer parsed by code from
        // before this column keeps its old `parsed_at` as its first time.
        firstParsedAt: sql`coalesce(${responses.firstParsedAt}, ${responses.parsedAt}, now())`,
      })
      .where(eq(responses.id, responseId));
    return 'parsed';
  });
}

/** Gives up on an answer after its last delivery. A parsed answer is left alone. */
export async function markParseFailed(
  db: Database,
  responseId: number,
): Promise<void> {
  await db
    .update(responses)
    .set({ parseStatus: 'failed' })
    .where(
      and(eq(responses.id, responseId), ne(responses.parseStatus, 'parsed')),
    );
}

export interface SweepOptions {
  /** Only answers saved at least this long ago: newer ones may have a task on its way. */
  olderThanMs: number;
  /** The most answers one sweep enqueues. */
  limit?: number;
  /** Only answers with a higher id: the `lastId` of the batch before. */
  afterId?: number;
  /**
   * Also answers parsed by an older parser version, and answers whose parsing
   * failed. This is the backfill after the parser changes.
   */
  includeOutdated?: boolean;
}

/**
 * Enqueues a parse task for every `ok` answer that still waits: the ones
 * whose task was never created, because a database commit can succeed and the
 * enqueue after it can fail. Enqueueing an answer whose task already exists
 * is harmless, because the dedupe key is the same.
 */
export async function sweepUnparsed(
  db: Database,
  queue: TaskQueue,
  opts: SweepOptions,
): Promise<{ enqueued: number; failed: number; lastId: number | null }> {
  const waiting = and(
    inArray(responses.parseStatus, ['none', 'queued']),
    lt(
      responses.completedAt,
      sql`now() - make_interval(secs => ${opts.olderThanMs / 1000})`,
    ),
  );
  const outdated = or(
    eq(responses.parseStatus, 'failed'),
    and(
      eq(responses.parseStatus, 'parsed'),
      lt(responses.parserVersion, PARSER_VERSION),
    ),
  );
  const rows = await db
    .select({ id: responses.id })
    .from(responses)
    .where(
      and(
        eq(responses.status, 'ok'),
        gt(responses.id, opts.afterId ?? 0),
        opts.includeOutdated ? or(waiting, outdated) : waiting,
      ),
    )
    .orderBy(asc(responses.id))
    .limit(opts.limit ?? 1000);

  const enqueued: number[] = [];
  let failed = 0;
  for (const { id } of rows) {
    try {
      await enqueueParse(queue, id);
      enqueued.push(id);
    } catch {
      failed++;
    }
  }
  if (enqueued.length > 0) {
    // An answer parsed by an older version stays `parsed`, so its mentions
    // stay in the metrics until the new ones replace them.
    await db
      .update(responses)
      .set({ parseStatus: 'queued' })
      .where(
        and(
          inArray(responses.id, enqueued),
          inArray(responses.parseStatus, ['none', 'failed']),
        ),
      );
  }
  return {
    enqueued: enqueued.length,
    failed,
    // Null when there was nothing left to look at.
    lastId: rows.at(-1)?.id ?? null,
  };
}

/**
 * White space as the parser's `\s` sees it once the text is in NFKC form,
 * which turns the no-break spaces into plain ones. It is passed to the
 * database as a value, so no backslash is lost in an SQL template.
 */
const WHITE_SPACE = String.raw`[\s\u1680\u2028\u2029\uFEFF]+`;

/**
 * A text as the selection compares it: NFKC, capitals folded away, one space
 * for each run of white space. The collation `pg_c_utf8` folds by Unicode's
 * simple rules whatever the locale of the database is, as the parser's
 * regular expressions do: the capital sigma and both small ones compare
 * equal. `casefold` came with PostgreSQL 18.
 */
const plain = (text: SQL) =>
  sql`regexp_replace(casefold(normalize(${text}, NFKC) collate "pg_c_utf8"), ${WHITE_SPACE}, ' ', 'g')`;

/**
 * The parsed answers of a project that the parser may read differently
 * because of some of its brands: with `brandIds` those brands, without it
 * every brand added after the answer was last parsed.
 *
 * An answer is picked when it has a mention of such a brand or a citation
 * linked to it, when its text holds the brand's name or an alias, or when it
 * cites the brand's site. This is wider than the parser on purpose, which
 * also wants whole words, the capitals of a case-sensitive brand, and a name
 * outside a URL: an answer picked for nothing is parsed to the same rows,
 * and an answer not picked would keep its old ones.
 *
 * The parser reduces a brand's domain to its registrable part, which SQL
 * cannot do. So a citation counts when its domain is the brand's, or the end
 * of it after a dot: `example.com` for `www.example.com` and
 * `docs.example.com`.
 */
async function answersToParseAgain(
  db: Database,
  projectId: number,
  brandIds?: readonly number[],
): Promise<number[]> {
  // With `brandIds`: those brands, for every answer. Without: every brand,
  // for the answers parsed before it was added.
  const wanted =
    brandIds === undefined
      ? sql`true`
      : sql`b.id = any(${sql.param(brandIds)}::bigint[])`;
  const concerns = (parsedAt: SQL) =>
    brandIds === undefined ? sql`b.created_at > ${parsedAt}` : sql`true`;
  const { rows } = await db.execute<{ id: number }>(sql`
    with chosen as materialized (
      select b.id, b.created_at, lower(b.domain) as domain,
        array(
          select btrim(${plain(sql`form`)})
          from unnest(array_append(b.aliases, b.name)) as form
          -- An empty name is in every text, and the parser finds it in none.
          where btrim(${plain(sql`form`)}) <> ''
        ) as forms
      from brands b
      where b.project_id = ${projectId}
        and ${wanted}
    ),
    -- The text is prepared once for each answer, and only for an answer
    -- that one of the brands can concern.
    stored as materialized (
      select a.id, a.parsed_at, ${plain(sql`a.answer_text`)} as text
      from responses a join runs r on r.id = a.run_id
      where r.project_id = ${projectId}
        and a.status = 'ok' and a.parse_status = 'parsed'
        and a.answer_text is not null
        and exists (select 1 from chosen b where ${concerns(sql`a.parsed_at`)})
    )
    select s.id::int as id
    from stored s
    where exists (
      select 1 from chosen b
      where ${concerns(sql`s.parsed_at`)}
        and (
          exists (
            select 1 from unnest(b.forms) as form
            where position(form in s.text) > 0
          )
          or exists (
            select 1 from mentions m
            where m.response_id = s.id and m.brand_id = b.id
          )
          or exists (
            select 1 from citations c
            where c.response_id = s.id
              and (
                c.brand_id = b.id
                or (
                  c.domain <> ''
                  and (
                    c.domain = b.domain
                    or right(b.domain, length(c.domain) + 1) = '.' || c.domain
                  )
                )
              )
          )
        )
    )
    order by s.id
  `);
  return rows.map((row) => row.id);
}

/** Parses each of these answers again and resolves with the ids it parsed. */
async function parseAgain(db: Database, ids: readonly number[]) {
  const parsed: number[] = [];
  for (const id of ids) {
    const outcome = await parseResponse(db, id, PARSER_VERSION, {
      force: true,
    });
    if (outcome === 'parsed') parsed.push(id);
  }
  return parsed;
}

/**
 * Parses again every answer of a project that may name or cite a brand added
 * after the answer was last parsed. So a new brand, from the seed file or
 * from the promotion step, gets its mentions and its citations in the
 * answers already stored, without a new PARSER_VERSION.
 *
 * Running it twice does nothing the second time: a parsed answer is newer
 * than the brand. Resolves with the ids of the answers it parsed.
 */
export async function reparseForNewBrands(
  db: Database,
  projectId: number,
): Promise<number[]> {
  return parseAgain(db, await answersToParseAgain(db, projectId));
}

/**
 * Parses again every answer of a project that these brands concern, however
 * long ago it was parsed: an answer that has a mention of one or a citation
 * linked to one, that may name one as it is now, or that cites its site. The
 * seed step calls it for the brands whose aliases, domain, or case setting
 * it changed, so an added alias gets its history and a removed one loses its
 * mentions.
 *
 * Unlike `reparseForNewBrands`, every call parses these answers. Resolves
 * with the ids of the answers it parsed.
 */
export async function reparseForBrands(
  db: Database,
  projectId: number,
  brandIds: readonly number[],
): Promise<number[]> {
  if (brandIds.length === 0) return [];
  return parseAgain(db, await answersToParseAgain(db, projectId, brandIds));
}
