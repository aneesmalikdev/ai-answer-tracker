import {
  ANALYSIS_PROVIDERS,
  type AnalysisProvider,
  type AnswerAnalyser,
} from '../contracts/analysis.ts';
import type { Fetch } from '../engines/http.ts';
import { createFakeAnalyser } from './fake.ts';
import { createGeminiAnalyser } from './gemini.ts';
import { createOpenRouterAnalyser } from './openrouter.ts';

/** The environment variable that holds each live provider's API key. */
export const ANALYSIS_KEY_VARIABLES: Record<
  Exclude<AnalysisProvider, 'fake'>,
  string
> = {
  gemini: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

/**
 * The analyser the environment asks for:
 * - `ANALYSIS_PROVIDER` empty: none. The model stage is off, and no answer
 *   is read. This is the default everywhere, so made-up readings can never
 *   reach a real database by accident.
 * - `fake`: the fake analyser, for local development.
 * - `gemini` or `openrouter`: that provider, with the model in
 *   `ANALYSIS_MODEL` and the provider's API key.
 */
export function analyserFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  opts: { fetch?: Fetch } = {},
): AnswerAnalyser | undefined {
  const provider = env.ANALYSIS_PROVIDER || undefined;
  if (provider === undefined) return undefined;
  if (!(ANALYSIS_PROVIDERS as readonly string[]).includes(provider)) {
    throw new Error(
      `ANALYSIS_PROVIDER is "${provider}"; it must be one of ${ANALYSIS_PROVIDERS.join(', ')}`,
    );
  }
  if (provider === 'fake') return createFakeAnalyser();

  const live = provider as Exclude<AnalysisProvider, 'fake'>;
  const model = env.ANALYSIS_MODEL;
  if (!model) throw new Error(`ANALYSIS_PROVIDER=${live} needs ANALYSIS_MODEL`);
  const variable = ANALYSIS_KEY_VARIABLES[live];
  const apiKey = env[variable];
  if (!apiKey) throw new Error(`ANALYSIS_PROVIDER=${live} needs ${variable}`);
  const settings = { apiKey, model, fetch: opts.fetch };
  return live === 'gemini'
    ? createGeminiAnalyser(settings)
    : createOpenRouterAnalyser(settings);
}
