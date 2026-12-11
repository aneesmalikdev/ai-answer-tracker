import type { EngineId } from '@tracker/core';

/** What the dashboard needs to draw an engine: its name, logo, and colour. */
export interface EngineMeta {
  /**
   * A short name for a column heading. The full label from the API, such as
   * "OpenAI API, web search on", is shown beside it wherever there is room.
   */
  name: string;
  /** The site whose icon stands for the engine. */
  domain: string;
  /** Sets `--e`, the engine's colour, for bars, rings, and heat cells. */
  className: string;
  /** Sets `--c`, the same colour, for a chart point or a legend swatch. */
  seriesClassName: string;
}

export const ENGINES: Record<EngineId, EngineMeta> = {
  openai: {
    name: 'OpenAI',
    domain: 'openai.com',
    className: 'e-openai',
    seriesClassName: 'c-openai',
  },
  anthropic: {
    name: 'Anthropic',
    domain: 'anthropic.com',
    className: 'e-anthropic',
    seriesClassName: 'c-anthropic',
  },
  google: {
    name: 'Gemini',
    domain: 'gemini.google.com',
    className: 'e-google',
    seriesClassName: 'c-google',
  },
  perplexity: {
    name: 'Perplexity',
    domain: 'perplexity.ai',
    className: 'e-perplexity',
    seriesClassName: 'c-perplexity',
  },
};

/** The short names alone. */
export const ENGINE_NAMES: Record<EngineId, string> = {
  openai: ENGINES.openai.name,
  anthropic: ENGINES.anthropic.name,
  google: ENGINES.google.name,
  perplexity: ENGINES.perplexity.name,
};
