import { PARSE_QUEUE, PARSER_VERSION } from '@tracker/core';
import { responses } from '@tracker/db';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.ts';

describe('worker skeleton', () => {
  const app = buildApp();
  afterAll(() => app.close());

  it('answers an unknown route with 404', async () => {
    const response = await app.inject({ method: 'POST', url: '/nothing-here' });

    expect(response.statusCode).toBe(404);
  });

  it('can import the shared packages', () => {
    expect(PARSE_QUEUE).toBe('parse');
    expect(PARSER_VERSION).toBeGreaterThan(0);
    expect(responses).toBeDefined();
  });
});
