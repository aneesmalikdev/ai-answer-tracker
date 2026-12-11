export { checkReply, nameKey, type CheckInput } from './check.ts';
export {
  createFakeAnalyser,
  fakeReply,
  type FakeAnalyserOptions,
} from './fake.ts';
export { analyserFromEnv } from './from-env.ts';
export { createGeminiAnalyser } from './gemini.ts';
export { createOpenRouterAnalyser } from './openrouter.ts';
export {
  ANALYSIS_PRICES,
  analysisCostUsd,
  type AnalysisPrice,
} from './prices.ts';
export {
  promoteProducts,
  PROMOTE_MAX_FOUND_RATIO,
  PROMOTE_MAX_PER_RUN,
  PROMOTE_MIN_ANSWERS,
  PROMOTE_MIN_SHARE,
  PROMOTE_WINDOW_DAYS,
  type BlockedProduct,
  type PromoteOptions,
  type PromoteResult,
  type Promotion,
  type RuleOutcome,
  type WindowStanding,
  windowStanding,
} from './promote.ts';
export { INSTRUCTIONS, REPLY_JSON_SCHEMA, userMessage } from './prompt.ts';
export {
  analyseResponse,
  analysisSpentUsdSince,
  markAnalysisFailed,
  sweepUnanalysed,
  type AnalyseOptions,
  type AnalyseOutcome,
  type AnalysisSweepOptions,
} from './store.ts';
