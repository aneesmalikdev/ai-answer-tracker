import type { ResponseSummary } from '@tracker/core';
import Link from 'next/link';
import { StatusBadge } from '@/components/badge';
import { BrandName } from '@/components/brand-name';
import { EngineName } from '@/components/engine-name';
import { withQuery } from '@/lib/api';
import { noBrandReason, noLatencyReason } from '@/lib/answers';
import { NONE, day, localDay, seconds, time } from '@/lib/format';
import type { DateRange } from '@/lib/params';
import { zoneLabel } from '@/lib/zone';

/**
 * The first tracked brand an answer names, or a dash with the reason there is
 * none.
 */
export function FirstBrandCell({
  call,
  domain,
  range,
}: {
  call: Pick<ResponseSummary, 'status' | 'parseStatus' | 'firstBrand'>;
  /** The brand's site, for its logo. */
  domain?: string | null | undefined;
  range: DateRange;
}) {
  const brand = call.status === 'ok' ? call.firstBrand : null;
  return (
    <td className="l">
      {brand ? (
        <BrandName
          id={brand.id}
          name={brand.name}
          domain={domain}
          href={withQuery(`/brands/${brand.id}`, range)}
        />
      ) : (
        <span className="nd">
          <span className="num">{NONE}</span>
          <span className="n">{noBrandReason(call)}</span>
        </span>
      )}
    </td>
  );
}

/** Every call of one page of the list, newest first. */
export function CallsTable({
  calls,
  domains,
  range,
  zone,
}: {
  calls: ResponseSummary[];
  /** The site of each tracked brand, by brand id. */
  domains: Map<number, string | null>;
  /** Carried along by every link. */
  range: DateRange;
  /** The reader's time zone. */
  zone: string;
}) {
  return (
    <div className="tw">
      <table className="t">
        <thead>
          <tr>
            <th scope="col" className="l pin">
              Run<small>{zoneLabel(zone)}</small>
            </th>
            <th scope="col" className="l">
              Engine
            </th>
            <th scope="col" className="l">
              Prompt
            </th>
            <th scope="col" className="l">
              First brand named
            </th>
            <th scope="col" className="l">
              Status
            </th>
            <th scope="col">Latency</th>
          </tr>
        </thead>
        <tbody>
          {calls.map((call) => (
            <tr key={call.id}>
              <td className="l pin">
                {/* On a narrow screen the cell breaks once, after the date. */}
                <Link href={withQuery(`/responses/${call.id}`, range)}>
                  <span style={{ whiteSpace: 'nowrap' }}>
                    {day(localDay(call.slot, zone))},
                  </span>{' '}
                  <span style={{ whiteSpace: 'nowrap' }}>
                    {time(call.slot, zone)}
                  </span>
                </Link>
                <span className="n">call {call.id}</span>
              </td>
              <td className="l">
                <EngineName id={call.engineId} />
              </td>
              <td className="l w">
                <Link
                  className="bn"
                  style={{ whiteSpace: 'normal' }}
                  href={withQuery(`/prompts/${call.prompt.id}`, range)}
                >
                  {call.prompt.text}
                </Link>
              </td>
              <FirstBrandCell
                call={call}
                domain={
                  call.firstBrand ? domains.get(call.firstBrand.id) : null
                }
                range={range}
              />
              <td className="l">
                <StatusBadge status={call.status} />
              </td>
              <td className={call.latencyMs === null ? 'nd' : undefined}>
                {call.latencyMs === null ? (
                  <>
                    <span className="num">{NONE}</span>
                    <span className="n">{noLatencyReason(call.status)}</span>
                  </>
                ) : (
                  <span>{seconds(call.latencyMs)}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
