// Picks the adapter for an engine row: the fake one, or the provider's own.

import type { EngineAdapter, EngineId } from '../contracts/engine.ts';
import { createFakeAdapter, type FakeAdapterOptions } from './fake.ts';

/** `fake` calls nothing and is the default. `live` calls the providers and costs money. */
export type EngineMode = 'fake' | 'live';

export interface AdapterConfig {
  mode: EngineMode;
  /** Where API keys are read from: `process.env` outside tests. */
  env: Readonly<Record<string, string | undefined>>;
  /** Settings for the fake adapter. */
  fake?: FakeAdapterOptions;
}

export function createAdapter(
  engine: { id: EngineId; model: string },
  config: AdapterConfig,
): EngineAdapter {
  if (config.mode === 'fake') return createFakeAdapter(engine.id, config.fake);
  throw new Error(`No live adapter is built for ${engine.id} yet`);
}
