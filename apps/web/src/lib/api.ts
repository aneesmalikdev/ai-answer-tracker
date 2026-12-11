// Every request the dashboard makes to the API, parsed with the contract
// schemas from @tracker/core. Server components call these; nothing here
// runs in the browser.

import {
  BrandDetailResponseSchema,
  BrandListSchema,
  CoMentionsResponseSchema,
  EnginesResponseSchema,
  PerceptionResponseSchema,
  PipelineResponseSchema,
  ProjectListSchema,
  PromptListSchema,
  PromptsResponseSchema,
  ResponseDetailSchema,
  ResponseListSchema,
  SourcesResponseSchema,
  VisibilityResponseSchema,
  VolatilityResponseSchema,
  type Project,
} from '@tracker/core';
import { connection } from 'next/server';
import type * as z from 'zod';
import type { DateRange } from './params.ts';
import { DEFAULT_ZONE } from './zone.ts';
import { readZone } from './zone-server.ts';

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

/**
 * `path` with the query and the reader's time zone, which the API counts the
 * days in. UTC is the API's own default, so it is left out.
 */
async function inZone(path: string, query: Query): Promise<string> {
  const zone = await readZone();
  return withQuery(path, {
    ...query,
    tz: zone === DEFAULT_ZONE ? undefined : zone,
  });
}

/**
 * The metrics below take the date range of the page: `toRange()` in
 * lib/params reads it from the address. Without one they cover every day.
 */
export const getVisibility = async (projectId: number, range: DateRange = {}) =>
  mustGet(
    await inZone(`/projects/${projectId}/metrics/visibility`, range),
    VisibilityResponseSchema,
  );

export const getVolatility = async (projectId: number, range: DateRange = {}) =>
  mustGet(
    await inZone(`/projects/${projectId}/metrics/volatility`, range),
    VolatilityResponseSchema,
  );

export const getPipeline = async (projectId: number, range: DateRange = {}) =>
  mustGet(
    await inZone(`/projects/${projectId}/metrics/pipeline`, range),
    PipelineResponseSchema,
  );

/** Prompts by brands: the mention rate of every pair. */
export const getPromptMatrix = async (
  projectId: number,
  range: DateRange = {},
) =>
  mustGet(
    await inZone(`/projects/${projectId}/metrics/prompts`, range),
    PromptsResponseSchema,
  );

/** The profile of each engine and the agreement of each pair. */
export const getEngines = async (projectId: number, range: DateRange = {}) =>
  mustGet(
    await inZone(`/projects/${projectId}/metrics/engines`, range),
    EnginesResponseSchema,
  );

/** The brand pairs that answers name together. */
export const getCoMentions = async (projectId: number, range: DateRange = {}) =>
  mustGet(
    await inZone(`/projects/${projectId}/metrics/comentions`, range),
    CoMentionsResponseSchema,
  );

/** The model stage's readings, and the products that are not tracked. */
export const getPerception = async (projectId: number, range: DateRange = {}) =>
  mustGet(
    await inZone(`/projects/${projectId}/metrics/perception`, range),
    PerceptionResponseSchema,
  );

/**
 * The cited sources; with `brandId`, only in the answers that name that
 * brand. Null when the project has no such brand.
 */
export const getSources = async (
  projectId: number,
  range: DateRange = {},
  brandId?: number,
) =>
  get(
    await inZone(`/projects/${projectId}/metrics/sources`, {
      ...range,
      brandId,
    }),
    SourcesResponseSchema,
  );

/** Everything for one brand's page, or null when no brand has that id. */
export const getBrandDetail = async (
  projectId: number,
  brandId: number,
  range: DateRange = {},
) =>
  get(
    await inZone(`/projects/${projectId}/metrics/brands/${brandId}`, range),
    BrandDetailResponseSchema,
  );

/** The tracked brands, each with how it came to be tracked. */
export const getBrands = (projectId: number) =>
  mustGet(`/projects/${projectId}/brands`, BrandListSchema);

export const getPrompts = (projectId: number) =>
  mustGet(`/projects/${projectId}/prompts`, PromptListSchema);

/** A page of answers. Its `from` and `to` are days in the reader's zone. */
export const getResponses = async (query: Query) =>
  mustGet(await inZone('/responses', query), ResponseListSchema);

/** One answer, or null when no answer has that id. */
export const getResponse = (id: number) =>
  get(`/responses/${id}`, ResponseDetailSchema);
