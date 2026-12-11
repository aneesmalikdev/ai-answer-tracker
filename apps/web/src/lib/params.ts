// Reading ids and filters out of a page's address.

/** A positive whole number from a path or query value, or undefined. */
export function toId(value: string | string[] | undefined): number | undefined {
  if (typeof value !== 'string' || !/^[1-9]\d{0,14}$/.test(value)) {
    return undefined;
  }
  return Number(value);
}

/** The value when it is one of the allowed ones, or undefined. */
export function toOneOf<T extends string>(
  value: string | string[] | undefined,
  allowed: readonly T[],
): T | undefined {
  return allowed.find((item) => item === value);
}

/** A `YYYY-MM-DD` day, or undefined. */
export function toDay(
  value: string | string[] | undefined,
): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return undefined;
  }
  return Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? undefined : value;
}

/** The days a page is narrowed to. Both are inclusive; either can be absent. */
export type DateRange = {
  from?: string | undefined;
  to?: string | undefined;
};

/**
 * The date range in a page's address: `?from=2026-12-05&to=2026-12-11`. The
 * links in the header write it, and every metrics route of the API takes the
 * same two names, so the result can go straight into a request.
 */
export function toRange(
  query: Record<string, string | string[] | undefined>,
): DateRange {
  return { from: toDay(query.from), to: toDay(query.to) };
}
