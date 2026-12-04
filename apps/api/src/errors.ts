// Every error the API returns has the body from the contract in @tracker/core:
//
//   { "error": { "code": "not_found", "message": "No answer has id 99." } }
//
// Routes throw an HttpError. The error handler turns it, and every other
// error, into that body with the status that goes with its code.

import {
  API_ERROR_STATUS,
  type ApiError,
  type ApiErrorCode,
} from '@tracker/core';
import type { FastifyError, FastifyInstance } from 'fastify';
import type * as z from 'zod';

type Issue = NonNullable<ApiError['error']['issues']>[number];

export class HttpError extends Error {
  readonly code: ApiErrorCode;
  readonly issues: Issue[] | undefined;

  constructor(code: ApiErrorCode, message: string, issues?: Issue[]) {
    super(message);
    this.name = 'HttpError';
    this.code = code;
    this.issues = issues;
  }
}

/**
 * Parses a query string, path parameters, or a body with its zod schema, or
 * throws a 400 that lists every value that failed. Routes call this rather
 * than `schema.parse`, so that a ZodError from anywhere else is a 500.
 */
export function validate<T extends z.ZodType>(
  schema: T,
  value: unknown,
  what: string,
): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new HttpError(
    'bad_request',
    `The ${what} is not valid.`,
    result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
  );
}

function errorBody(
  code: ApiErrorCode,
  message: string,
  issues?: Issue[],
): ApiError {
  return { error: { code, message, ...(issues ? { issues } : {}) } };
}

export function registerErrorHandlers(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof HttpError) {
      return reply
        .code(API_ERROR_STATUS[error.code])
        .send(errorBody(error.code, error.message, error.issues));
    }
    // The rate limit plugin throws a 429 after setting `retry-after`.
    if (error.statusCode === 429) {
      return reply
        .code(API_ERROR_STATUS.rate_limited)
        .send(
          errorBody(
            'rate_limited',
            'Too many requests. Wait for the seconds in retry-after.',
          ),
        );
    }
    // Fastify's own 4xx errors, such as a body that is not JSON. Their
    // messages describe the request and are safe to return.
    if (error.statusCode !== undefined && error.statusCode < 500) {
      return reply
        .code(API_ERROR_STATUS.bad_request)
        .send(errorBody('bad_request', error.message));
    }
    // Anything else is a bug or an outage. The details go to the log only.
    request.log.error({ err: error }, 'request failed');
    return reply
      .code(API_ERROR_STATUS.internal)
      .send(errorBody('internal', 'Something went wrong on the server.'));
  });
}

/** The 404 for a path no route matches. Sent through the same rate limit. */
export function notFoundBody(method: string, url: string): ApiError {
  const path = url.split('?')[0];
  return errorBody('not_found', `No route matches ${method} ${path}.`);
}
