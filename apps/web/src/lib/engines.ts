import type { EngineId } from '@tracker/core';

/**
 * A short name for a column heading. The full label from the API, such as
 * "OpenAI API, web search on", is shown beside it wherever there is room.
 */
export const ENGINE_NAMES: Record<EngineId, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Gemini',
  perplexity: 'Perplexity',
};
