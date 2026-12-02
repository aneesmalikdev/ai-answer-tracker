// The body of every error the API returns, whatever the route:
//
//   { "error": { "code": "not_found", "message": "No prompt has id 99." } }
//
// A success body never has a top-level `error` key, so a client can tell the
// two apart without looking at the status code.

import * as z from 'zod';

export const ApiErrorCodeSchema = z.enum([
  'bad_request',
  'unauthorized',
  'not_found',
  'conflict',
  'rate_limited',
  'internal',
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

/** The HTTP status that goes with each code. */
export const API_ERROR_STATUS = {
  /** A body, a query string, or a path parameter failed validation. */
  bad_request: 400,
  /** A write route was called without the right `x-admin-key` header. */
  unauthorized: 401,
  /** No such route, or no row with that id. */
  not_found: 404,
  /** The row already exists: a unique key rejected the write. */
  conflict: 409,
  /** Too many requests from one client to the public read routes. */
  rate_limited: 429,
  /** Anything unexpected. The details go to the log, not into the body. */
  internal: 500,
} as const satisfies Record<ApiErrorCode, number>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: ApiErrorCodeSchema,
    /** One sentence for a person. Never a stack trace, SQL, or a secret. */
    message: z.string(),
    /** Only with `bad_request`: one entry per value that failed validation. */
    issues: z
      .array(
        z.object({
          /** Where the value is, for example `aliases.0`. Empty for the body as a whole. */
          path: z.string(),
          message: z.string(),
        }),
      )
      .optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;
