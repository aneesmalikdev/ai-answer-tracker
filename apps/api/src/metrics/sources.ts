// The numbers behind /metrics/sources: which domains the engines cite.
// contracts/metrics.ts in @tracker/core defines every number; shared.ts says
// what an answer is.
//
// The parser stores a citation whose URL it cannot read with an empty domain.
// Such a citation counts as a citation, under the kind `other`, but no row of
// `domains` stands for it: there is no domain to name.

import {
  SOURCE_DOMAIN_LIMIT,
  SOURCE_KINDS,
  type SourceKind,
  type SourcesQuery,
  type SourcesResponse,
} from '@tracker/core';
import { brands, type Database } from '@tracker/db';
import { eq, sql } from 'drizzle-orm';
import { common, PARSED_ANSWER, rate, scope } from './shared.ts';

/**
 * Well-known domains by kind, written by hand for this project. Each entry is
 * a registrable domain, as `citations.domain` stores it. A domain that is not
 * listed is `other`; the list is short on purpose and makes no claim to be
 * complete.
 */
const KNOWN_DOMAINS: Record<
  Exclude<SourceKind, 'tracked_brand' | 'other'>,
  readonly string[]
> = {
  // Forums and social sites: the text is written by users.
  community: [
    'reddit.com',
    'quora.com',
    'x.com',
    'twitter.com',
    'linkedin.com',
    'facebook.com',
    'threads.net',
    'bsky.app',
    'medium.com',
    'substack.com',
    'ycombinator.com',
    'stackexchange.com',
    'stackoverflow.com',
    'indiehackers.com',
    'dev.to',
    'discord.com',
  ],
  video: ['youtube.com', 'youtu.be', 'vimeo.com', 'tiktok.com', 'twitch.tv'],
  // Software review sites and product directories.
  reviews: [
    'g2.com',
    'capterra.com',
    'trustpilot.com',
    'trustradius.com',
    'getapp.com',
    'softwareadvice.com',
    'producthunt.com',
    'gartner.com',
    'sourceforge.net',
    'alternativeto.net',
  ],
};

const KIND_OF_DOMAIN = new Map<string, SourceKind>(
  Object.entries(KNOWN_DOMAINS).flatMap(([kind, domains]) =>
    domains.map((domain) => [domain, kind as SourceKind] as const),
  ),
);

/** The kind of a cited domain. A tracked brand's own domain always wins. */
export function sourceKind(domain: string, brandId: number | null): SourceKind {
  if (brandId !== null) return 'tracked_brand';
  return KIND_OF_DOMAIN.get(domain) ?? 'other';
}

/** One domain and engine: its citations, and the answers that cite it. */
interface DomainCell extends Record<string, unknown> {
  domain: string;
  engine_id: string;
  brand_id: number | null;
  citations: number;
  answers: number;
}

interface Totals extends Record<string, unknown> {
  answers: number;
  cited_answers: number;
}

/** Null when `query.brandId` names a brand the project does not have. */
export async function sources(
  db: Database,
  projectId: number,
  query: SourcesQuery,
): Promise<SourcesResponse | null> {
  let brand: SourcesResponse['brand'] = null;
  if (query.brandId !== undefined) {
    const [row] = await db
      .select({
        id: brands.id,
        name: brands.name,
        projectId: brands.projectId,
      })
      .from(brands)
      .where(eq(brands.id, query.brandId));
    if (!row || row.projectId !== projectId) return null;
    brand = { brandId: row.id, name: row.name };
  }
  // With a brand: only the answers that mention it.
  const answerFilter = brand
    ? sql`${scope(projectId, query)} and ${PARSED_ANSWER} and exists (
        select 1 from mentions m
        where m.response_id = a.id and m.brand_id = ${brand.brandId}
      )`
    : sql`${scope(projectId, query)} and ${PARSED_ANSWER}`;

  const [head, totals, cells] = await Promise.all([
    common(db, projectId, query),
    db.execute<Totals>(sql`
      select count(*)::int as answers,
        count(*) filter (
          where exists (select 1 from citations c where c.response_id = a.id)
        )::int as cited_answers
      from responses a join runs r on r.id = a.run_id
      where ${answerFilter}
    `),
    db.execute<DomainCell>(sql`
      select c.domain, a.engine_id,
        max(c.brand_id)::int as brand_id,
        count(*)::int as citations,
        count(distinct a.id)::int as answers
      from citations c
        join responses a on a.id = c.response_id
        join runs r on r.id = a.run_id
      where ${answerFilter}
      group by 1, 2
    `),
  ]);
  const answers = totals.rows[0]?.answers ?? 0;

  interface Domain {
    domain: string;
    brandId: number | null;
    citations: number;
    answers: number;
    byEngine: Map<string, number>;
  }
  const byDomain = new Map<string, Domain>();
  for (const cell of cells.rows) {
    const entry = byDomain.get(cell.domain) ?? {
      domain: cell.domain,
      brandId: null,
      citations: 0,
      answers: 0,
      byEngine: new Map<string, number>(),
    };
    entry.brandId ??= cell.brand_id;
    entry.citations += cell.citations;
    // An answer comes from one engine, so the engines' answers add up.
    entry.answers += cell.answers;
    entry.byEngine.set(cell.engine_id, cell.answers);
    byDomain.set(cell.domain, entry);
  }
  const domains = [...byDomain.values()].map((entry) => ({
    ...entry,
    kind: sourceKind(entry.domain, entry.brandId),
  }));

  const citations = domains.reduce((sum, d) => sum + d.citations, 0);
  const ofKind = (kind: SourceKind) =>
    domains
      .filter((d) => d.kind === kind)
      .reduce((sum, d) => sum + d.citations, 0);

  return {
    ...head,
    brand,
    answers,
    citedAnswers: rate(totals.rows[0]?.cited_answers ?? 0, answers),
    citations,
    ownSite: rate(ofKind('tracked_brand'), citations),
    kinds: SOURCE_KINDS.map((kind) => ({ kind, citations: ofKind(kind) })),
    domains: domains
      .filter((d) => d.domain !== '')
      .sort(
        (a, b) =>
          b.answers - a.answers ||
          b.citations - a.citations ||
          a.domain.localeCompare(b.domain),
      )
      .slice(0, SOURCE_DOMAIN_LIMIT)
      .map((d) => ({
        domain: d.domain,
        kind: d.kind,
        brandId: d.brandId,
        citations: d.citations,
        answers: rate(d.answers, answers),
        byEngine: head.engines.map((engine) => ({
          engineId: engine.id,
          answers: d.byEngine.get(engine.id) ?? 0,
        })),
      })),
  };
}
