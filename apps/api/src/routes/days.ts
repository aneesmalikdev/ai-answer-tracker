// The `from` and `to` days of a query string, as the routes accept them.

import * as z from 'zod';

/**
 * A day PostgreSQL can hold. The contracts' date format allows the year 0000,
 * which PostgreSQL does not have: the query would fail, and the answer would
 * be a 500.
 */
const StorableDay = z.iso
  .date()
  .refine((day) => !day.startsWith('0000-'), 'There is no year 0000.');

/** Replaces `from` and `to` of a contract's query schema, with `.extend()`. */
export const storableDays = {
  from: StorableDay.optional(),
  to: StorableDay.optional(),
};
