import { describe, expect, it } from 'vitest';
import {
  API_ERROR_STATUS,
  ApiErrorCodeSchema,
  ApiErrorSchema,
} from './errors.ts';

describe('API error body', () => {
  it('accepts a code and a message', () => {
    const body = {
      error: { code: 'not_found', message: 'No prompt has id 99.' },
    };

    expect(ApiErrorSchema.parse(body)).toEqual(body);
  });

  it('accepts validation issues with their paths', () => {
    const body = {
      error: {
        code: 'bad_request',
        message: 'The request is not valid.',
        issues: [
          { path: 'aliases.0', message: 'Expected a string.' },
          { path: '', message: 'The body must be an object.' },
        ],
      },
    };

    expect(ApiErrorSchema.parse(body)).toEqual(body);
  });

  it.each([
    [
      'a code that is not on the list',
      { error: { code: 'teapot', message: 'x' } },
    ],
    ['a missing message', { error: { code: 'internal' } }],
    ['a flat body', { code: 'internal', message: 'x' }],
    [
      'an issue without a path',
      {
        error: {
          code: 'bad_request',
          message: 'x',
          issues: [{ message: 'y' }],
        },
      },
    ],
  ])('rejects %s', (_name, body) => {
    expect(ApiErrorSchema.safeParse(body).success).toBe(false);
  });

  it('gives every code one HTTP error status', () => {
    expect(Object.keys(API_ERROR_STATUS).sort()).toEqual(
      [...ApiErrorCodeSchema.options].sort(),
    );
    for (const status of Object.values(API_ERROR_STATUS)) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(600);
    }
  });
});
