import type { MessageUsage } from '../../../shared/types';

/**
 * Estimates token count cleanly for mixed CJK + ASCII text when a provider omits usage.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++;
    } else {
      other++;
    }
  }
  return Math.max(1, Math.round(cjk * 0.72 + other * 0.27));
}

export function finalizeUsage(params: {
  model?: string;
  startedAt: number;
  firstTokenAt?: number;
  endedAt?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  costUsd?: number;
  promptTextForFallback: string;
  outputTextForFallback: string;
}): MessageUsage {
  const endedAt = params.endedAt ?? Date.now();
  const durationMs = Math.max(1, endedAt - params.startedAt);
  const ttftMs =
    typeof params.firstTokenAt === 'number' && params.firstTokenAt >= params.startedAt
      ? Math.max(1, params.firstTokenAt - params.startedAt)
      : undefined;

  const hasExactTokens =
    (typeof params.inputTokens === 'number' && params.inputTokens > 0) ||
    (typeof params.outputTokens === 'number' && params.outputTokens > 0);

  const inputTokens =
    typeof params.inputTokens === 'number' && params.inputTokens > 0
      ? params.inputTokens
      : estimateTokens(params.promptTextForFallback);

  const outputTokens =
    typeof params.outputTokens === 'number' && params.outputTokens > 0
      ? params.outputTokens
      : estimateTokens(params.outputTextForFallback);

  const cacheReadTokens = params.cacheReadTokens || 0;
  const cacheWriteTokens = params.cacheWriteTokens || 0;
  const reasoningTokens = params.reasoningTokens || 0;
  const totalTokens = inputTokens + outputTokens;

  // Compute generation throughput (tok/s) excluding TTFT wait where possible
  const genDurationMs =
    ttftMs !== undefined && durationMs - ttftMs >= 150 ? durationMs - ttftMs : durationMs;
  const tokensPerSec =
    outputTokens > 0
      ? Number((outputTokens / Math.max(genDurationMs / 1000, 0.1)).toFixed(1))
      : undefined;

  return {
    model: params.model,
    inputTokens,
    outputTokens,
    cacheReadTokens: cacheReadTokens > 0 ? cacheReadTokens : undefined,
    cacheWriteTokens: cacheWriteTokens > 0 ? cacheWriteTokens : undefined,
    reasoningTokens: reasoningTokens > 0 ? reasoningTokens : undefined,
    totalTokens,
    durationMs,
    ttftMs,
    tokensPerSec,
    costUsd: params.costUsd,
    estimated: !hasExactTokens,
  };
}
