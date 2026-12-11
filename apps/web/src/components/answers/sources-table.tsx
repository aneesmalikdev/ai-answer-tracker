import type { ResponseCitation } from '@tracker/core';
import { BrandName } from '@/components/brand-name';
import { Logo } from '@/components/logo';
import { withQuery } from '@/lib/api';
import { safeUrl } from '@/lib/answers';
import type { DateRange } from '@/lib/params';

/**
 * The sources an answer cites, in its own order: the title as a link, the
 * site with its logo tile, and the tracked brand that owns the site, if any.
 */
export function SourcesTable({
  citations,
  brands,
  range,
}: {
  citations: ResponseCitation[];
  /** The tracked brands by id, to name the owner of a site. */
  brands: Map<number, { name: string; domain: string | null }>;
  range: DateRange;
}) {
  return (
    <div className="tw">
      <table className="t">
        <thead>
          <tr>
            <th scope="col">No.</th>
            <th scope="col" className="l">
              Title
            </th>
            <th scope="col" className="l">
              Domain
            </th>
            <th scope="col" className="l">
              Owned by a tracked brand
            </th>
          </tr>
        </thead>
        <tbody>
          {citations.map((citation) => {
            const href = safeUrl(citation.url);
            const text = citation.title || citation.url;
            const owner =
              citation.brandId === null
                ? undefined
                : brands.get(citation.brandId);
            return (
              <tr key={citation.position}>
                <td>{citation.position}</td>
                <td className="l w" style={{ overflowWrap: 'anywhere' }}>
                  {href ? (
                    <a href={href} rel="nofollow noopener noreferrer">
                      {text}
                    </a>
                  ) : (
                    text
                  )}
                </td>
                <td className="l">
                  <Logo name={citation.domain} domain={citation.domain} />
                  {citation.domain}
                </td>
                <td className="l">
                  {citation.brandId !== null ? (
                    <BrandName
                      id={citation.brandId}
                      name={owner?.name ?? `Brand ${citation.brandId}`}
                      domain={owner?.domain}
                      href={withQuery(`/brands/${citation.brandId}`, range)}
                    />
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
