import type { ModelUsage } from "../model.js";
import type { PricingRates, PricingTable } from "../modelConfig.js";

export type PricingSource = "config" | "provider" | "unpriced";

export interface UsageCostCalculation {
  costUsd: number | null;
  source: PricingSource;
  matchedModel: string | null;
  rates: PricingRates | null;
}

export const TOKENS_PER_PRICE_UNIT = 1_000_000;

/**
 * Pricing rates are configured in USD per million tokens. Cache rates fall
 * back to the input rate when omitted so a configured price never silently
 * treats cached input as free.
 */
export function calculateUsageCost(
  provider: string,
  model: string,
  usage: ModelUsage,
  pricing: PricingTable,
): UsageCostCalculation {
  const providerRates = pricing[provider];
  const candidates = [usage.actualModel, model].filter(
    (value, index, all): value is string => value !== undefined && value !== "" && all.indexOf(value) === index,
  );
  for (const candidate of candidates) {
    const rates = providerRates?.[candidate];
    if (rates === undefined) continue;
    const inputRate = rates.input;
    const outputRate = rates.output;
    const cacheReadRate = rates.cache_read ?? inputRate;
    const cacheWriteRate = rates.cache_write ?? inputRate;
    const costUsd = (
      usage.inputTokens * inputRate +
      usage.outputTokens * outputRate +
      (usage.cacheReadTokens ?? 0) * cacheReadRate +
      (usage.cacheWriteTokens ?? 0) * cacheWriteRate
    ) / TOKENS_PER_PRICE_UNIT;
    return { costUsd, source: "config", matchedModel: candidate, rates };
  }
  if (typeof usage.providerCostUsd === "number" && Number.isFinite(usage.providerCostUsd)) {
    return { costUsd: usage.providerCostUsd, source: "provider", matchedModel: null, rates: null };
  }
  return { costUsd: null, source: "unpriced", matchedModel: null, rates: null };
}
