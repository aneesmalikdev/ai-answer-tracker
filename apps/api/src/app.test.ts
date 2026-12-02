import { ENGINE_IDS } from '@tracker/core';
import { projects } from '@tracker/db';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.ts';

describe('api skeleton', () => {
  const app = buildApp();
  afterAll(() => app.close());

  it('answers an unknown route with 404', async () => {
    const response = await app.inject({ method: 'GET', url: '/nothing-here' });

    expect(response.statusCode).toBe(404);
  });

  it('can import the shared packages', () => {
    expect(ENGINE_IDS).toHaveLength(4);
    expect(projects).toBeDefined();
  });
});
