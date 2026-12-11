// The bodies of the routes for a project and what it tracks:
//
//   POST /projects                GET /projects
//   POST /projects/:id/brands     GET /projects/:id/brands     PATCH /brands/:id
//   POST /projects/:id/prompts    GET /projects/:id/prompts    PATCH /prompts/:id
//
// The POST and PATCH routes need the `x-admin-key` header; the GET routes are
// public. A create answers 201 with the new row, and a PATCH 200 with the
// changed row. A slug, a brand name, or a prompt text that is already taken
// is a 409 `conflict`.
//
// Nothing is deleted, and two things never change: a brand's name and a
// prompt's text. Answers and mentions point at them, so changing either would
// relabel answers already collected. To stop asking a prompt, set `active` to
// false; to match a brand under another name, add that name as an alias.
//
// Request bodies reject keys they do not know, so a misspelt `caseSensitve`
// is a 400 instead of a setting quietly left out.

import * as z from 'zod';

const Id = z.int().positive();
const Timestamp = z.iso.datetime();
/** Text with the spaces around it removed, and something left. */
const Text = z.string().trim().min(1);

/** Lower-case words joined by hyphens, such as `ai-search-visibility-tools`. */
export const SlugSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Expected a kebab-case slug');

/** A registrable domain in lower case, such as `example.com`: no scheme, path, or `www.` */
export const DomainSchema = z
  .string()
  .regex(/^(?!www\.)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Expected a bare domain');

// --- Projects ------------------------------------------------------------

export const ProjectSchema = z.object({
  id: Id,
  slug: z.string(),
  name: z.string(),
  createdAt: Timestamp,
});
export type Project = z.infer<typeof ProjectSchema>;

/** `GET /projects`: every project, oldest first. */
export const ProjectListSchema = z.object({ items: z.array(ProjectSchema) });
export type ProjectList = z.infer<typeof ProjectListSchema>;

/** `POST /projects` */
export const CreateProjectBodySchema = z.strictObject({
  slug: SlugSchema,
  name: Text,
});
export type CreateProjectBody = z.infer<typeof CreateProjectBodySchema>;

// --- Brands --------------------------------------------------------------

export const BrandSchema = z.object({
  id: Id,
  projectId: Id,
  name: z.string(),
  /** Other names the parser matches, such as a short form. */
  aliases: z.array(z.string()),
  /** The brand's own site. A citation on it counts as citing the brand. */
  domain: z.string().nullable(),
  /** For names that are also ordinary words. */
  caseSensitive: z.boolean(),
  createdAt: Timestamp,
});
export type Brand = z.infer<typeof BrandSchema>;

/**
 * What the promotion step saw when it added a brand by itself: the answers
 * that named the product, out of the answers it looked at.
 */
export const BrandPromotionSchema = z.object({
  promotedAt: Timestamp,
  answers: z.number().int().nonnegative(),
  sample: z.number().int().nonnegative(),
});
export type BrandPromotion = z.infer<typeof BrandPromotionSchema>;

/** A brand in the list, with how it came to be tracked. */
export const BrandListItemSchema = BrandSchema.extend({
  /** Null for a brand a person added; set for one the tracker added itself. */
  promotion: BrandPromotionSchema.nullable(),
});
export type BrandListItem = z.infer<typeof BrandListItemSchema>;

/** `GET /projects/:id/brands`: the project's brands in the order they were added. */
export const BrandListSchema = z.object({
  items: z.array(BrandListItemSchema),
});
export type BrandList = z.infer<typeof BrandListSchema>;

/** `POST /projects/:id/brands` */
export const CreateBrandBodySchema = z.strictObject({
  name: Text,
  aliases: z.array(Text).default([]),
  domain: DomainSchema.nullable().default(null),
  caseSensitive: z.boolean().default(false),
});
export type CreateBrandBody = z.infer<typeof CreateBrandBodySchema>;

/**
 * `PATCH /brands/:id`: the fields to change, at least one. `aliases` replaces
 * the whole list, and `domain: null` removes the domain. Answers parsed
 * before the change keep their mentions until they are parsed again.
 */
export const UpdateBrandBodySchema = z
  .strictObject({
    aliases: z.array(Text).optional(),
    domain: DomainSchema.nullable().optional(),
    caseSensitive: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Send at least one of aliases, domain, and caseSensitive',
  });
export type UpdateBrandBody = z.infer<typeof UpdateBrandBodySchema>;

// --- Prompts -------------------------------------------------------------

export const PromptSchema = z.object({
  id: Id,
  projectId: Id,
  text: z.string(),
  /** Only active prompts are asked when a run is planned. */
  active: z.boolean(),
  createdAt: Timestamp,
});
export type Prompt = z.infer<typeof PromptSchema>;

/** The query string of `GET /projects/:id/prompts`. Leave `active` out for all. */
export const PromptListQuerySchema = z.object({
  active: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type PromptListQuery = z.infer<typeof PromptListQuerySchema>;

/** `GET /projects/:id/prompts`: in the order they were added. */
export const PromptListSchema = z.object({ items: z.array(PromptSchema) });
export type PromptList = z.infer<typeof PromptListSchema>;

/** `POST /projects/:id/prompts`. A new prompt is active. */
export const CreatePromptBodySchema = z.strictObject({ text: Text });
export type CreatePromptBody = z.infer<typeof CreatePromptBodySchema>;

/** `PATCH /prompts/:id`: only `active` can change. */
export const UpdatePromptBodySchema = z.strictObject({ active: z.boolean() });
export type UpdatePromptBody = z.infer<typeof UpdatePromptBodySchema>;
