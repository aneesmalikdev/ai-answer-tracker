// Picks the adapter for an engine row: the fake one, or the provider's own.

import type { EngineAdapter, EngineId } from '../contracts/engine.ts';
import { createFakeAdapter, type FakeAdapterOptions } from './fake.ts';
import type { Fetch } from './http.ts';
import { createAnthropicAdapter } from './anthropic.ts';
import { createGoogleAdapter } from './google.ts';
import { createOpenAiAdapter } from './openai.ts';
import { createPerplexityAdapter } from './perplexity.ts';

/** `fake` calls nothing and is the default. `live` calls the providers and costs money. */
export type EngineMode = 'fake' | 'live';

/** The environment variable that holds each provider's API key. */
export const API_KEY_VARIABLES: Record<EngineId, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  google: 'GEMINI_API_KEY',
  perplexity: 'PERPLEXITY_API_KEY',
};

export interface AdapterConfig {
  mode: EngineMode;
  /** Where API keys are read from: `process.env` outside tests. */
  env: Readonly<Record<string, string | undefined>>;
  /** Settings for the fake adapter. */
  fake?: FakeAdapterOptions;
  /** Replaced in tests. */
  fetch?: Fetch;
}

export function createAdapter(
  engine: { id: EngineId; model: string },
  config: AdapterConfig,
): EngineAdapter {
  if (config.mode === 'fake') return createFakeAdapter(engine.id, config.fake);

  const variable = API_KEY_VARIABLES[engine.id];
  const apiKey = config.env[variable];
  if (!apiKey) {
    throw new Error(`${variable} is not set, so ${engine.id} cannot run live`);
  }
  const opts = { apiKey, model: engine.model, fetch: config.fetch };
  switch (engine.id) {
    case 'openai':
      return createOpenAiAdapter(opts);
    case 'anthropic':
      return createAnthropicAdapter(opts);
    case 'google':
      return createGoogleAdapter(opts);
    case 'perplexity':
      return createPerplexityAdapter(opts);
  }
}
