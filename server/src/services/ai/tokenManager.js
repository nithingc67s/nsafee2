import AIUsage from '../../models/AIUsage.js';
import { isDatabaseConnected } from '../../config/db.js';
import { AIValidationError } from '../../modules/ai/utils/aiErrors.js';

export function estimateTokens(text = '') {
  if (!text) return 0;
  const str = typeof text === 'string' ? text : JSON.stringify(text);
  const trimmed = str.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export function calculateEstimatedCostUsd({
  inputTokens = 0,
  outputTokens = 0,
  providerConfig = {}
}) {
  const inRate = Number(providerConfig?.costPer1kInputUsd ?? 0);
  const outRate = Number(providerConfig?.costPer1kOutputUsd ?? 0);
  const cost = (Math.max(0, inputTokens) / 1000) * inRate + (Math.max(0, outputTokens) / 1000) * outRate;
  return Number(cost.toFixed(6));
}

export function normalizeProviderUsage(rawUsage, fallbackInputText = '', fallbackOutputText = '') {
  if (rawUsage && typeof rawUsage === 'object') {
    const inputTokens = Number(
      rawUsage.promptTokenCount ??
        rawUsage.prompt_tokens ??
        rawUsage.prompt_eval_count ??
        rawUsage.inputTokens ??
        0
    );
    const outputTokens = Number(
      rawUsage.candidatesTokenCount ??
        rawUsage.completion_tokens ??
        rawUsage.eval_count ??
        rawUsage.outputTokens ??
        0
    );
    if (inputTokens > 0 || outputTokens > 0) {
      return {
        inputTokens: Math.max(0, Math.round(inputTokens)),
        outputTokens: Math.max(0, Math.round(outputTokens)),
        totalTokens: Math.max(0, Math.round(inputTokens + outputTokens)),
        tokenCountSource: 'provider'
      };
    }
  }

  const inputTokens = estimateTokens(fallbackInputText);
  const outputTokens = estimateTokens(fallbackOutputText);
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    tokenCountSource: 'estimated'
  };
}

export function validateTokenBudgetForRequest({
  systemInstruction = '',
  prompt = '',
  maxInputTokens = 24000,
  requestedMaxOutputTokens = null,
  maxOutputTokensCap = 4096
}) {
  const estimatedInputTokens = estimateTokens(systemInstruction) + estimateTokens(prompt);
  if (estimatedInputTokens > maxInputTokens) {
    throw new AIValidationError(
      `Request input (${estimatedInputTokens} estimated tokens) exceeds configured limit of ${maxInputTokens} tokens. Reduce context size and retry.`
    );
  }
  const outputLimit = requestedMaxOutputTokens
    ? Math.min(Math.max(64, Number(requestedMaxOutputTokens)), maxOutputTokensCap)
    : maxOutputTokensCap;

  return {
    estimatedInputTokens,
    outputTokenLimit: outputLimit
  };
}

export async function checkDailyUsageBudgets({
  user = null,
  institutionId = 'default-institution',
  estimatedInputTokens = 0,
  budgets = {}
}) {
  if (!isDatabaseConnected()) return { allowed: true };

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const userLimit = Number(budgets?.perUserDailyTokenLimit || 0);
  const instLimit = Number(budgets?.institutionDailyTokenLimit || 0);

  if (user?._id && userLimit > 0) {
    const [row] = await AIUsage.aggregate([
      {
        $match: {
          userId: user._id,
          createdAt: { $gte: startOfDay },
          cacheStatus: { $nin: ['HIT_EXACT', 'HIT_SEMANTIC', 'COALESCED'] }
        }
      },
      { $group: { _id: null, total: { $sum: '$totalTokens' } } }
    ]);
    const used = Number(row?.total || 0);
    if (used + estimatedInputTokens > userLimit) {
      const err = new Error(
        `Daily user AI token budget (${userLimit.toLocaleString()} tokens) reached. Cached answers remain available.`
      );
      err.statusCode = 429;
      err.code = 'USER_TOKEN_BUDGET_EXCEEDED';
      throw err;
    }
  }

  if (institutionId && instLimit > 0) {
    const [row] = await AIUsage.aggregate([
      {
        $match: {
          institutionId,
          createdAt: { $gte: startOfDay },
          cacheStatus: { $nin: ['HIT_EXACT', 'HIT_SEMANTIC', 'COALESCED'] }
        }
      },
      { $group: { _id: null, total: { $sum: '$totalTokens' } } }
    ]);
    const used = Number(row?.total || 0);
    if (used + estimatedInputTokens > instLimit) {
      const err = new Error(
        `Institutional daily AI token budget (${instLimit.toLocaleString()} tokens) reached.`
      );
      err.statusCode = 429;
      err.code = 'INSTITUTION_TOKEN_BUDGET_EXCEEDED';
      throw err;
    }
  }

  return { allowed: true };
}
