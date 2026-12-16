import { randomUuid, type IdGenerator } from "../../kernel/random.js";

import type { Clock } from "../../kernel/clock.js";
import type { ModelUsage } from "../model.js";
import type { PricingTable } from "../modelConfig.js";
import { calculateUsageCost, type PricingSource } from "./pricing.js";

export interface UsageEntry {
  schema_version: 1;
  entry_id: string;
  timestamp: string;
  provider: string;
  model: string;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number | null;
  pricing_source: PricingSource;
  priced_model: string | null;
  idempotency_key?: string;
}

export interface UsageLedgerRepository {
  append(entry: UsageEntry): Promise<void>;
  list(): Promise<UsageEntry[]>;
}

export interface UsageSummary {
  entries: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  unpricedEntries: number;
  byProvider: Record<string, {
    entries: number;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    unpricedEntries: number;
  }>;
}

export class UsageAccountingService {
  constructor(
    private readonly repository: UsageLedgerRepository,
    private readonly loadPricing: (cwd: string | undefined) => Promise<PricingTable>,
    private readonly clock: Clock,
    private readonly generateId: IdGenerator = randomUuid,
  ) {}

  async record(
    provider: string,
    model: string,
    usage: ModelUsage,
    cwd?: string,
    options: { idempotencyKey?: string } = {},
  ): Promise<UsageEntry> {
    const pricing = await this.loadPricing(cwd);
    const calculation = calculateUsageCost(provider, model, usage, pricing);
    const entry: UsageEntry = {
      schema_version: 1,
      entry_id: this.generateId(),
      timestamp: this.clock.now().toISOString(),
      provider,
      model: usage.actualModel ?? model,
      requests: usage.requests,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cache_read_tokens: usage.cacheReadTokens ?? 0,
      cache_write_tokens: usage.cacheWriteTokens ?? 0,
      cost_usd: calculation.costUsd,
      pricing_source: calculation.source,
      priced_model: calculation.matchedModel,
      ...(options.idempotencyKey === undefined ? {} : { idempotency_key: options.idempotencyKey }),
    };
    await this.repository.append(entry);
    return entry;
  }

  async entries(): Promise<UsageEntry[]> {
    return this.repository.list();
  }

  async summary(): Promise<UsageSummary> {
    return summarizeUsage(await this.repository.list());
  }
}

export function summarizeUsage(entries: readonly UsageEntry[]): UsageSummary {
  const summary: UsageSummary = {
    entries: 0,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
    unpricedEntries: 0,
    byProvider: {},
  };
  for (const entry of entries) {
    const cost = entry.cost_usd ?? 0;
    summary.entries += 1;
    summary.requests += entry.requests;
    summary.inputTokens += entry.input_tokens;
    summary.outputTokens += entry.output_tokens;
    summary.cacheReadTokens += entry.cache_read_tokens;
    summary.cacheWriteTokens += entry.cache_write_tokens;
    summary.costUsd += cost;
    if (entry.cost_usd === null) summary.unpricedEntries += 1;
    const provider = summary.byProvider[entry.provider] ?? {
      entries: 0,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      unpricedEntries: 0,
    };
    provider.entries += 1;
    provider.requests += entry.requests;
    provider.inputTokens += entry.input_tokens;
    provider.outputTokens += entry.output_tokens;
    provider.costUsd += cost;
    if (entry.cost_usd === null) provider.unpricedEntries += 1;
    summary.byProvider[entry.provider] = provider;
  }
  return summary;
}
