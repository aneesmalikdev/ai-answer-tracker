// The data set the tests of breakdowns.ts, sources.ts, and the metrics routes
// share. Every expected number in those tests is counted by hand from the
// table below.
//
// One project with four brands (Alpha, Beta, Gamma, and Delta, which no answer
// names), three prompts (the third is never asked), and two engines that
// answer, openai and google.
//
//   run 1, 8 December, 2 samples            names, in order     cites
//   1  prompt one  openai  sample 1         Alpha Beta Gamma    alpha.example, reddit.com twice, blog.example
//   2  prompt one  openai  sample 2         Beta Alpha
//   3  prompt one  google  sample 1         Alpha Beta          youtube.com, g2.com
//   4  prompt one  google  sample 2         Beta
//   5  prompt two  openai  sample 1         Gamma Alpha         reddit.com
//   6  prompt two  openai  sample 2         (no brand)
//   7  prompt two  google  sample 1         Gamma
//   8  prompt two  google  sample 2         (no brand)
//   run 2, 9 December, 1 sample
//   9  prompt one  openai                   Alpha               alpha.example
//   10 prompt one  google                   not parsed yet: it does not count
//   11 prompt two  openai                   Beta Gamma
//   12 prompt two  google                   Alpha Gamma Beta
//
// So 11 answers count: 6 from openai and 5 from google; 8 on the first day
// and 3 on the second; 5 to prompt one and 6 to prompt two. Alpha and Beta are
// each named in 6 answers and Gamma in 5: 17 mentions.
//
// Another project asks one question once, and its answer names its own brand
// and cites reddit.com. None of it may show up in the first project's numbers.
//
// `seedThirdDay` adds a day on which the prompts have different numbers of
// answers. Only the tests that call it have it, each on its own database:
//
//   run 3, 10 December, 2 samples           names, in order     cites
//   13 prompt one  openai  sample 1         Alpha Beta
//   14 prompt two  openai  sample 1         Alpha Beta          a citation with no domain, blog.example
//   15 prompt two  openai  sample 2         Beta Alpha
//   16 prompt two  google  sample 1         Beta
//
// On that day Alpha is named in 1 of 1 answers to prompt one and in 2 of 3 to
// prompt two: fewer answers, and the higher rate. Beta is named in every
// answer to both, second in answer 13 and second, first, first in the others.

import {
  brands,
  citations,
  engines,
  mentions,
  projects,
  prompts,
  responses,
  runs,
  type Database,
} from '@tracker/db';

export interface Fixture {
  projectId: number;
  otherProjectId: number;
  brand: { alpha: number; beta: number; gamma: number; delta: number };
  foreignBrandId: number;
  prompt: { one: number; two: number; three: number };
  /** `responses.id` of each answer, by its number in the table above. */
  answer: Record<number, number>;
}

export const DAY_ONE = '2026-12-08';
export const DAY_TWO = '2026-12-09';
export const DAY_THREE = '2026-12-10';

/** `count` out of `n`, as the API builds a Rate. */
export const rate = (count: number, n: number) => ({
  value: n === 0 ? null : count / n,
  count,
  n,
});

const completedAt = new Date(`${DAY_ONE}T06:01:00Z`);

/** Inserts one answer with its mentions and citations; resolves with its id. */
async function answer(
  db: Database,
  runId: number,
  promptId: number,
  engineId: 'openai' | 'google',
  sampleNo: number,
  opts: {
    names?: number[];
    /** `[domain, brand id or null]` per citation. */
    cites?: [string, number | null][];
    parsed?: boolean;
    text?: string;
    searchCalls?: number;
  } = {},
): Promise<number> {
  const parsed = opts.parsed ?? true;
  const [row] = await db
    .insert(responses)
    .values({
      runId,
      promptId,
      engineId,
      sampleNo,
      status: 'ok',
      // 10 characters, unless the test sets another text.
      answerText: opts.text ?? 'An answer.',
      searchCalls: opts.searchCalls ?? null,
      latencyMs: 1000,
      completedAt,
      parseStatus: parsed ? 'parsed' : 'none',
      parserVersion: parsed ? 1 : null,
      parsedAt: parsed ? completedAt : null,
    })
    .returning({ id: responses.id });
  const responseId = row!.id;

  const cites = opts.cites ?? [];
  const citedBrands = new Set(cites.map(([, brandId]) => brandId));
  const names = opts.names ?? [];
  if (names.length > 0) {
    await db.insert(mentions).values(
      names.map((brandId, index) => ({
        responseId,
        brandId,
        position: index + 1,
        firstOffset: index * 10,
        occurrences: 1,
        snippet: `Sentence ${responseId} about brand ${brandId}.`,
        cited: citedBrands.has(brandId),
        parserVersion: 1,
      })),
    );
  }
  if (cites.length > 0) {
    await db.insert(citations).values(
      cites.map(([domain, brandId], index) => ({
        responseId,
        position: index + 1,
        url: `https://${domain}/page-${index + 1}`,
        domain,
        brandId,
      })),
    );
  }
  return responseId;
}

export async function seedMetricsFixture(db: Database): Promise<Fixture> {
  await db.insert(engines).values(
    (['openai', 'anthropic', 'google', 'perplexity'] as const).map((id) => ({
      id,
      label: `${id} label`,
      model: `${id}-1`,
      webSearch: true,
    })),
  );
  const [project, other] = await db
    .insert(projects)
    .values([
      { slug: 'one', name: 'One' },
      { slug: 'two', name: 'Two' },
    ])
    .returning();
  const projectId = project!.id;
  const otherProjectId = other!.id;

  const [alpha, beta, gamma, delta, foreign] = await db
    .insert(brands)
    .values([
      {
        projectId,
        name: 'Alpha',
        aliases: ['Alfa'],
        domain: 'alpha.example',
      },
      { projectId, name: 'Beta' },
      { projectId, name: 'Gamma' },
      { projectId, name: 'Delta' },
      { projectId: otherProjectId, name: 'Foreign' },
    ])
    .returning();
  const brand = {
    alpha: alpha!.id,
    beta: beta!.id,
    gamma: gamma!.id,
    delta: delta!.id,
  };

  const [one, two, three, elsewhere] = await db
    .insert(prompts)
    .values([
      { projectId, text: 'Prompt one?' },
      { projectId, text: 'Prompt two?' },
      { projectId, text: 'Prompt three?' },
      { projectId: otherProjectId, text: 'Elsewhere?' },
    ])
    .returning();
  const prompt = { one: one!.id, two: two!.id, three: three!.id };

  const [runOne, runTwo, otherRun] = await db
    .insert(runs)
    .values([
      {
        projectId,
        slot: new Date(`${DAY_ONE}T06:00:00Z`),
        trigger: 'schedule',
        status: 'done',
        samplesPerPrompt: 2,
      },
      {
        projectId,
        slot: new Date(`${DAY_TWO}T06:00:00Z`),
        trigger: 'schedule',
        status: 'done',
        samplesPerPrompt: 1,
      },
      {
        projectId: otherProjectId,
        slot: new Date(`${DAY_ONE}T06:00:00Z`),
        trigger: 'schedule',
        status: 'done',
        samplesPerPrompt: 1,
      },
    ])
    .returning();

  const { alpha: A, beta: B, gamma: C } = brand;
  const r1 = runOne!.id;
  const r2 = runTwo!.id;
  const ids: Record<number, number> = {};
  ids[1] = await answer(db, r1, prompt.one, 'openai', 1, {
    names: [A, B, C],
    cites: [
      ['alpha.example', A],
      ['reddit.com', null],
      ['reddit.com', null],
      ['blog.example', null],
    ],
    // 40 characters.
    text: 'An answer that is forty characters long.',
    searchCalls: 2,
  });
  ids[2] = await answer(db, r1, prompt.one, 'openai', 2, {
    names: [B, A],
    searchCalls: 4,
  });
  ids[3] = await answer(db, r1, prompt.one, 'google', 1, {
    names: [A, B],
    cites: [
      ['youtube.com', null],
      ['g2.com', null],
    ],
  });
  ids[4] = await answer(db, r1, prompt.one, 'google', 2, { names: [B] });
  ids[5] = await answer(db, r1, prompt.two, 'openai', 1, {
    names: [C, A],
    cites: [['reddit.com', null]],
  });
  ids[6] = await answer(db, r1, prompt.two, 'openai', 2);
  ids[7] = await answer(db, r1, prompt.two, 'google', 1, { names: [C] });
  ids[8] = await answer(db, r1, prompt.two, 'google', 2);
  ids[9] = await answer(db, r2, prompt.one, 'openai', 1, {
    names: [A],
    cites: [['alpha.example', A]],
  });
  ids[10] = await answer(db, r2, prompt.one, 'google', 1, { parsed: false });
  ids[11] = await answer(db, r2, prompt.two, 'openai', 1, { names: [B, C] });
  ids[12] = await answer(db, r2, prompt.two, 'google', 1, { names: [A, C, B] });

  await answer(db, otherRun!.id, elsewhere!.id, 'openai', 1, {
    names: [foreign!.id],
    cites: [['reddit.com', null]],
  });

  return {
    projectId,
    otherProjectId,
    brand,
    foreignBrandId: foreign!.id,
    prompt,
    answer: ids,
  };
}

/** Adds run 3 of the table above to a seeded fixture, and its answers to `f.answer`. */
export async function seedThirdDay(db: Database, f: Fixture): Promise<void> {
  const [run] = await db
    .insert(runs)
    .values({
      projectId: f.projectId,
      slot: new Date(`${DAY_THREE}T06:00:00Z`),
      trigger: 'schedule',
      status: 'done',
      samplesPerPrompt: 2,
    })
    .returning();
  const runId = run!.id;
  const { alpha: A, beta: B } = f.brand;

  f.answer[13] = await answer(db, runId, f.prompt.one, 'openai', 1, {
    names: [A, B],
  });
  f.answer[14] = await answer(db, runId, f.prompt.two, 'openai', 1, {
    names: [A, B],
    cites: [
      // The parser stores no domain for a URL it cannot read.
      ['', null],
      ['blog.example', null],
    ],
  });
  f.answer[15] = await answer(db, runId, f.prompt.two, 'openai', 2, {
    names: [B, A],
  });
  f.answer[16] = await answer(db, runId, f.prompt.two, 'google', 1, {
    names: [B],
  });
}
