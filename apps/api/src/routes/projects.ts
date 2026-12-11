// The public read routes for a project and what it tracks, with the bodies
// contracts/projects.ts describes:
//
//   GET /projects
//   GET /projects/:id/brands
//   GET /projects/:id/prompts
//
// The dashboard reads its project, its brand names, and its list of prompts
// from these. The write routes of the same contract are not built yet.

import {
  PromptListQuerySchema,
  type BrandList,
  type ProjectList,
  type PromptList,
} from '@tracker/core';
import {
  brands,
  projects,
  promotions,
  prompts,
  type Database,
} from '@tracker/db';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import * as z from 'zod';
import { HttpError, validate } from '../errors.ts';

const ParamsSchema = z.object({ id: z.coerce.number().int().positive() });

/** Throws the 404 unless the project exists, so an empty list means "none yet". */
async function requireProject(db: Database, id: number): Promise<void> {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, id));
  if (!project) throw new HttpError('not_found', `No project has id ${id}.`);
}

export function projectRoutes(app: FastifyInstance, db: Database): void {
  app.get('/projects', async (): Promise<ProjectList> => {
    const rows = await db.select().from(projects).orderBy(asc(projects.id));
    return {
      items: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });

  app.get('/projects/:id/brands', async (request): Promise<BrandList> => {
    const { id } = validate(ParamsSchema, request.params, 'project id');
    await requireProject(db, id);
    const rows = await db
      .select({ brand: brands, promotion: promotions })
      .from(brands)
      .leftJoin(promotions, eq(promotions.brandId, brands.id))
      .where(eq(brands.projectId, id))
      .orderBy(asc(brands.id));
    return {
      items: rows.map(({ brand, promotion }) => ({
        ...brand,
        createdAt: brand.createdAt.toISOString(),
        // A brand with a promotion row was added by the tracker itself.
        promotion: promotion && {
          promotedAt: promotion.promotedAt.toISOString(),
          answers: promotion.answers,
          sample: promotion.sample,
        },
      })),
    };
  });

  app.get('/projects/:id/prompts', async (request): Promise<PromptList> => {
    const { id } = validate(ParamsSchema, request.params, 'project id');
    const query = validate(
      PromptListQuerySchema,
      request.query,
      'query string',
    );
    await requireProject(db, id);
    const rows = await db
      .select()
      .from(prompts)
      .where(
        and(
          eq(prompts.projectId, id),
          query.active === undefined
            ? undefined
            : eq(prompts.active, query.active),
        ),
      )
      .orderBy(asc(prompts.id));
    return {
      items: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });
}
