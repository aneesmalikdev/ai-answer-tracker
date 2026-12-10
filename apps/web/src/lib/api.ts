// Every request the dashboard makes to the API, parsed with the contract
// schemas from @tracker/core. Server components call these; nothing here
// runs in the browser.

import {
  PipelineResponseSchema,
  ProjectListSchema,
  PromptListSchema,
  ResponseDetailSchema,
  ResponseListSchema,
  VisibilityResponseSchema,
  VolatilityResponseSchema,
  type Project,
} from '@tracker/core';
import { connection } from 'next/server';
import type * as z from 'zod';

/** How long Next.js serves a fetched API response again, in seconds. */
const REVALIDATE_SECONDS = 300;

/** The API answered with an error, or did not answer. */
export class ApiRequestError extends Error {
  readonly status: number;

  constructor(status: number, path: string) {
    super(`The API answered ${status} for ${path}`);
    this.name = 'ApiRequestError';
    this.status = status;
  }
}

type Query = Record<string, string | number | undefined>;

/** `/path?a=1&b=2`, leaving out the values that are undefined. */
export function withQuery(path: string, query: Query = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

/**
 * Fetches one API path and parses the body. Returns null for a 404, so a page
 * can call `notFound()`, and throws an ApiRequestError for anything else.
 */
async function get<T extends z.ZodType>(
  path: string,
  schema: T,
): Promise<z.output<T> | null> {
  // Wait for a real request: without this, `next build` would call the API to
  // prerender the page, and the image would ship with that day's numbers.
  await connection();
  const base = process.env.API_URL || 'http://localhost:4000';
  const response = await fetch(base + path, {
    next: { revalidate: REVALIDATE_SECONDS },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new ApiRequestError(response.status, path);
  return schema.parse(await response.json());
}

/** Like `get`, for a path that must exist once the project does. */
async function mustGet<T extends z.ZodType>(
  path: string,
  schema: T,
): Promise<z.output<T>> {
  const body = await get(path, schema);
  if (body === null) throw new ApiRequestError(404, path);
  return body;
}

/** The project the dashboard shows: the one named in PROJECT_SLUG, or the first. */
export async function getProject(): Promise<Project> {
  const { items } = await mustGet('/projects', ProjectListSchema);
  const slug = process.env.PROJECT_SLUG;
  const project = items.find((item) => item.slug === slug) ?? items[0];
  if (!project) throw new ApiRequestError(404, '/projects');
  return project;
}

export const getVisibility = (projectId: number) =>
  mustGet(
    `/projects/${projectId}/metrics/visibility`,
    VisibilityResponseSchema,
  );

export const getVolatility = (projectId: number) =>
  mustGet(
    `/projects/${projectId}/metrics/volatility`,
    VolatilityResponseSchema,
  );

export const getPipeline = (projectId: number) =>
  mustGet(`/projects/${projectId}/metrics/pipeline`, PipelineResponseSchema);

export const getPrompts = (projectId: number) =>
  mustGet(`/projects/${projectId}/prompts`, PromptListSchema);

export const getResponses = (query: Query) =>
  mustGet(withQuery('/responses', query), ResponseListSchema);

/** One answer, or null when no answer has that id. */
export const getResponse = (id: number) =>
  get(`/responses/${id}`, ResponseDetailSchema);
