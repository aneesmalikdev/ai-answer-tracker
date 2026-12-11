import type { BrandRow, ProjectRow, PromptRow } from '@tracker/db';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  BrandListSchema,
  CreateBrandBodySchema,
  CreateProjectBodySchema,
  CreatePromptBodySchema,
  ProjectListSchema,
  PromptListQuerySchema,
  PromptListSchema,
  UpdateBrandBodySchema,
  UpdatePromptBodySchema,
  type Brand,
  type Project,
  type Prompt,
} from './projects.ts';

const createdAt = '2026-12-04T09:00:00.000Z';

describe('projects', () => {
  it('accepts a slug and a name, trimming the name', () => {
    expect(
      CreateProjectBodySchema.parse({ slug: 'crm-tools', name: ' CRM tools ' }),
    ).toEqual({ slug: 'crm-tools', name: 'CRM tools' });
  });

  it.each([
    ['a slug with capitals', { slug: 'CRM-tools', name: 'CRM' }],
    ['a slug with spaces', { slug: 'crm tools', name: 'CRM' }],
    ['a slug with a trailing hyphen', { slug: 'crm-', name: 'CRM' }],
    ['an empty name', { slug: 'crm', name: '   ' }],
    ['an unknown key', { slug: 'crm', name: 'CRM', owner: 'me' }],
  ])('rejects %s', (_case, body) => {
    expect(CreateProjectBodySchema.safeParse(body).success).toBe(false);
  });

  it('lists projects inside `items`', () => {
    const list = {
      items: [{ id: 1, slug: 'crm-tools', name: 'CRM tools', createdAt }],
    };
    expect(ProjectListSchema.parse(list)).toEqual(list);
  });
});

describe('brands', () => {
  it('fills the defaults of a new brand', () => {
    expect(CreateBrandBodySchema.parse({ name: 'Acme' })).toEqual({
      name: 'Acme',
      aliases: [],
      domain: null,
      caseSensitive: false,
    });
  });

  it('accepts every field of a new brand', () => {
    const body = {
      name: 'Acme',
      aliases: ['Acme Inc'],
      domain: 'acme.example',
      caseSensitive: true,
    };
    expect(CreateBrandBodySchema.parse(body)).toEqual(body);
  });

  it.each([
    [
      'a domain with a scheme',
      { name: 'Acme', domain: 'https://acme.example' },
    ],
    ['a domain with www.', { name: 'Acme', domain: 'www.acme.example' }],
    ['a domain with a path', { name: 'Acme', domain: 'acme.example/about' }],
    ['an empty alias', { name: 'Acme', aliases: [''] }],
    ['a misspelt key', { name: 'Acme', caseSensitve: true }],
  ])('rejects a new brand with %s', (_case, body) => {
    expect(CreateBrandBodySchema.safeParse(body).success).toBe(false);
  });

  it('changes only the fields sent, and can remove the domain', () => {
    expect(UpdateBrandBodySchema.parse({ domain: null })).toEqual({
      domain: null,
    });
    expect(UpdateBrandBodySchema.parse({ aliases: ['Acme'] })).toEqual({
      aliases: ['Acme'],
    });
  });

  it('rejects a change with nothing in it', () => {
    expect(UpdateBrandBodySchema.safeParse({}).success).toBe(false);
  });

  it('cannot rename a brand', () => {
    expect(UpdateBrandBodySchema.safeParse({ name: 'Acme 2' }).success).toBe(
      false,
    );
  });

  it('lists brands inside `items`', () => {
    const list = {
      items: [
        {
          id: 7,
          projectId: 1,
          name: 'Acme',
          aliases: [],
          domain: null,
          caseSensitive: false,
          createdAt,
          promotion: null,
        },
        {
          id: 8,
          projectId: 1,
          name: 'Zenith',
          aliases: [],
          domain: null,
          caseSensitive: true,
          createdAt,
          // Added by the tracker itself.
          promotion: { promotedAt: createdAt, answers: 12, sample: 320 },
        },
      ],
    };
    expect(BrandListSchema.parse(list)).toEqual(list);
  });
});

describe('prompts', () => {
  it('trims the text of a new prompt', () => {
    expect(
      CreatePromptBodySchema.parse({ text: ' Which CRM is best? ' }),
    ).toEqual({ text: 'Which CRM is best?' });
  });

  it.each([
    ['empty text', { text: '  ' }],
    ['an `active` flag', { text: 'Which CRM?', active: false }],
  ])('rejects a new prompt with %s', (_case, body) => {
    expect(CreatePromptBodySchema.safeParse(body).success).toBe(false);
  });

  it('changes only `active`', () => {
    expect(UpdatePromptBodySchema.parse({ active: false })).toEqual({
      active: false,
    });
    expect(
      UpdatePromptBodySchema.safeParse({ active: false, text: 'New text' })
        .success,
    ).toBe(false);
    expect(UpdatePromptBodySchema.safeParse({}).success).toBe(false);
  });

  it('reads `active` from query-string text', () => {
    expect(PromptListQuerySchema.parse({ active: 'true' })).toEqual({
      active: true,
    });
    expect(PromptListQuerySchema.parse({ active: 'false' })).toEqual({
      active: false,
    });
    expect(PromptListQuerySchema.parse({})).toEqual({});
    expect(PromptListQuerySchema.safeParse({ active: 'yes' }).success).toBe(
      false,
    );
  });

  it('lists prompts inside `items`', () => {
    const list = {
      items: [
        { id: 3, projectId: 1, text: 'Which CRM?', active: true, createdAt },
      ],
    };
    expect(PromptListSchema.parse(list)).toEqual(list);
  });
});

describe('rows', () => {
  it('returns each row as it is stored, with the time as text', () => {
    expectTypeOf<Omit<Project, 'createdAt'>>().toEqualTypeOf<
      Omit<ProjectRow, 'createdAt'>
    >();
    expectTypeOf<Omit<Brand, 'createdAt'>>().toEqualTypeOf<
      Omit<BrandRow, 'createdAt'>
    >();
    expectTypeOf<Omit<Prompt, 'createdAt'>>().toEqualTypeOf<
      Omit<PromptRow, 'createdAt'>
    >();
  });
});
