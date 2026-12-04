// The check on write routes: the `x-admin-key` header must equal ADMIN_KEY.

import { createHash, timingSafeEqual } from 'node:crypto';
import type { preHandlerAsyncHookHandler } from 'fastify';
import { HttpError } from './errors.ts';

// Both sides are hashed first, so they have the same length, which
// timingSafeEqual needs, and the comparison time says nothing about the key.
const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * A preHandler for write routes. With no admin key configured, every call is
 * refused: a missing setting closes the routes rather than opening them.
 */
export function requireAdminKey(
  adminKey: string | undefined,
): preHandlerAsyncHookHandler {
  const expected = adminKey ? digest(adminKey) : undefined;
  return async (request) => {
    const given = request.headers['x-admin-key'];
    if (
      expected === undefined ||
      typeof given !== 'string' ||
      !timingSafeEqual(digest(given), expected)
    ) {
      throw new HttpError(
        'unauthorized',
        'This route needs a valid x-admin-key header.',
      );
    }
  };
}
