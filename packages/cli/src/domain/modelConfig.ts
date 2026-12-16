import type { Environment } from "../core/environment.js";
import { InputError } from "../core/errors.js";
import type { CapabilityOverrides, CapabilityStatus, ModelSelection } from "./model.js";
import {
  configNumber,
  configString,
  isConfigObject,
  rejectUnknownKeys,
  type ConfigIssue,
  type ConfigObject,
} from "./config/index.js";

export const PROVIDER_IDS = [
  "openai",
  "openrouter",
  "azure",
  "vercel",
  "anthropic",
  "openai-compatible",
  "codex",
  "claude",
  "agent",
  "opencode",
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface ProviderDefaults {
  label: string;
  credentialEnv: string | null;
  baseUrl: string | null;
  model: string | null;
  kind: "model" | "agent";
}

export const PROVIDER_DEFAULTS: Record<ProviderId, ProviderDefaults> = {
  openai: { label: "OpenAI", credentialEnv: "OPENAI_API_KEY", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", kind: "model" },
  openrouter: { label: "OpenRouter", credentialEnv: "OPENROUTER_API_KEY", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini", kind: "model" },
  azure: { label: "Azure OpenAI", credentialEnv: "AZURE_OPENAI_API_KEY", baseUrl: null, model: null, kind: "model" },
  vercel: { label: "Vercel AI Gateway", credentialEnv: "AI_GATEWAY_API_KEY", baseUrl: "https://ai-gateway.vercel.sh/v1", model: "openai/gpt-4o-mini", kind: "model" },
  anthropic: { label: "Anthropic", credentialEnv: "ANTHROPIC_API_KEY", baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-4-20250514", kind: "model" },
  "openai-compatible": { label: "OpenAI-compatible endpoint", credentialEnv: "WA_API_KEY", baseUrl: null, model: null, kind: "model" },
  codex: { label: "Codex CLI", credentialEnv: null, baseUrl: null, model: null, kind: "agent" },
  claude: { label: "Claude Code CLI", credentialEnv: null, baseUrl: null, model: null, kind: "agent" },
  agent: { label: "Configured agent executable", credentialEnv: null, baseUrl: null, model: null, kind: "agent" },
  opencode: { label: "OpenCode CLI", credentialEnv: null, baseUrl: null, model: null, kind: "agent" },
};

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

export interface ModelSettings {
  provider?: ProviderId;
  model?: string;
  apiBase?: string;
  credentialEnv?: string;
  apiVersion?: string;
  capabilityOverrides?: CapabilityOverrides;
}

export interface ModelOverrides {
  provider?: string;
  model?: string;
  apiBase?: string;
  keyEnv?: string;
  apiVersion?: string;
}

export interface PricingRates {
  input: number;
  output: number;
  cache_read?: number;
  cache_write?: number;
}

export type PricingTable = Record<string, Record<string, PricingRates>>;

const MODEL_KEYS = ["provider", "model", "apiBase", "credentialEnv", "apiVersion", "capabilities"] as const;
const CAPABILITY_KEYS = ["completion", "toolCalling", "agentExecution", "usageReporting", "promptCaching"] as const;
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

export function parseModelSettings(value: unknown, path: string, issues: ConfigIssue[]): ModelSettings {
  if (!isConfigObject(value)) {
    issues.push({ path, message: "must be a mapping" });
    return {};
  }
  rejectUnknownKeys(value, MODEL_KEYS, path, issues);
  const provider = configString(value.provider, `${path}.provider`, issues);
  if (provider !== undefined && !isProviderId(provider)) {
    issues.push({ path: `${path}.provider`, message: `unknown provider "${provider}"` });
  }
  const credentialEnv = configString(value.credentialEnv, `${path}.credentialEnv`, issues);
  if (credentialEnv !== undefined && !ENV_NAME.test(credentialEnv)) {
    issues.push({ path: `${path}.credentialEnv`, message: "must be an environment variable name" });
  }
  const model = configString(value.model, `${path}.model`, issues);
  const apiBase = configString(value.apiBase, `${path}.apiBase`, issues);
  const apiVersion = configString(value.apiVersion, `${path}.apiVersion`, issues);
  const capabilityOverrides = parseCapabilityOverrides(value.capabilities, `${path}.capabilities`, issues);
  return {
    ...(provider !== undefined && isProviderId(provider) ? { provider } : {}),
    ...(model === undefined ? {} : { model }),
    ...(apiBase === undefined ? {} : { apiBase }),
    ...(credentialEnv === undefined ? {} : { credentialEnv }),
    ...(apiVersion === undefined ? {} : { apiVersion }),
    ...(capabilityOverrides === undefined ? {} : { capabilityOverrides }),
  };
}

export function parseCapabilityOverrides(value: unknown, path: string, issues: ConfigIssue[]): CapabilityOverrides | undefined {
  if (value === undefined) return undefined;
  if (!isConfigObject(value)) {
    issues.push({ path, message: "must be a mapping" });
    return undefined;
  }
  rejectUnknownKeys(value, CAPABILITY_KEYS, path, issues);
  const result: CapabilityOverrides = {};
  for (const key of CAPABILITY_KEYS) {
    const raw = value[key];
    if (raw === undefined) continue;
    if (raw !== "supported" && raw !== "unsupported" && raw !== "unknown") {
      issues.push({ path: `${path}.${key}`, message: "must be supported, unsupported or unknown" });
      continue;
    }
    result[key] = raw as CapabilityStatus;
  }
  return result;
}

export function parsePricingTable(value: unknown, path: string, issues: ConfigIssue[]): PricingTable {
  if (!isConfigObject(value)) {
    issues.push({ path, message: "must be a mapping" });
    return {};
  }
  const table: PricingTable = {};
  for (const [provider, models] of Object.entries(value)) {
    if (provider.trim() === "") {
      issues.push({ path, message: "provider names must be non-empty" });
      continue;
    }
    if (!isConfigObject(models)) {
      issues.push({ path: `${path}.${provider}`, message: "must be a model mapping" });
      continue;
    }
    const result: Record<string, PricingRates> = {};
    for (const [model, rates] of Object.entries(models)) {
      const at = `${path}.${provider}.${model}`;
      if (model.trim() === "") {
        issues.push({ path: `${path}.${provider}`, message: "model names must be non-empty" });
        continue;
      }
      if (!isConfigObject(rates)) {
        issues.push({ path: at, message: "must be a rate mapping" });
        continue;
      }
      rejectUnknownKeys(rates, ["input", "output", "cache_read", "cache_write"], at, issues);
      const input = configNumber(rates.input, `${at}.input`, issues, { min: 0 });
      const output = configNumber(rates.output, `${at}.output`, issues, { min: 0 });
      const cacheRead = configNumber(rates.cache_read, `${at}.cache_read`, issues, { min: 0 });
      const cacheWrite = configNumber(rates.cache_write, `${at}.cache_write`, issues, { min: 0 });
      if (input !== undefined && output !== undefined) {
        result[model] = {
          input,
          output,
          ...(cacheRead === undefined ? {} : { cache_read: cacheRead }),
          ...(cacheWrite === undefined ? {} : { cache_write: cacheWrite }),
        };
      }
    }
    table[provider] = result;
  }
  return table;
}

export function resolveModelSelection(
  overrides: ModelOverrides | undefined,
  user: ModelSettings | undefined,
  env: Environment,
  projectRoot?: string,
): ModelSelection | undefined {
  const provider = overrides?.provider?.trim() || env.get("WA_MODEL_PROVIDER")?.trim() || user?.provider;
  if (provider === undefined || provider === "") return undefined;
  if (!isProviderId(provider)) return { provider };
  const defaults = PROVIDER_DEFAULTS[provider];
  const model = overrides?.model ?? env.get("WA_MODEL") ?? user?.model ?? defaults.model ?? undefined;
  const apiBase = provider === "azure"
    ? (overrides?.apiBase ?? env.get("AZURE_OPENAI_ENDPOINT") ?? user?.apiBase)
    : (overrides?.apiBase ?? env.get("WA_API_BASE_URL") ?? user?.apiBase ?? defaults.baseUrl ?? undefined);
  const keyEnv = overrides?.keyEnv ?? env.get("WA_MODEL_KEY_ENV") ?? user?.credentialEnv ?? defaults.credentialEnv ?? undefined;
  const apiVersion = overrides?.apiVersion ?? env.get("WA_AZURE_API_VERSION") ?? user?.apiVersion;
  const capabilityOverrides = user?.capabilityOverrides;
  return {
    provider,
    ...(model === undefined || model.trim() === "" ? {} : { model }),
    ...(apiBase === undefined || apiBase.trim() === "" ? {} : { apiBase }),
    ...(keyEnv === undefined || keyEnv === "" ? {} : { keyEnv }),
    ...(apiVersion === undefined || apiVersion.trim() === "" ? {} : { apiVersion }),
    ...(capabilityOverrides === undefined ? {} : { capabilityOverrides }),
    ...(projectRoot === undefined || projectRoot.trim() === "" ? {} : { projectRoot }),
  };
}

export function applyModelSettingsRaw(models: unknown, patch: Partial<ModelSettings>): ConfigObject {
  if (models !== undefined && !isConfigObject(models)) {
    throw new InputError("config-path", "models must be a mapping before updating model fields");
  }
  return { ...(isConfigObject(models) ? models : {}), ...patch };
}

export function applyPricingRateRaw(
  pricing: unknown,
  provider: string,
  model: string,
  rates: PricingRates,
): ConfigObject {
  if (pricing !== undefined && !isConfigObject(pricing)) {
    throw new InputError("config-path", "pricing must be a mapping");
  }
  const next: ConfigObject = { ...(isConfigObject(pricing) ? pricing : {}) };
  const table = next[provider];
  if (table !== undefined && !isConfigObject(table)) {
    throw new InputError("config-path", `pricing.${provider} must be a mapping`);
  }
  next[provider] = { ...(isConfigObject(table) ? table : {}), [model]: rates };
  return next;
}

export function removePricingRateRaw(pricing: unknown, provider: string, model: string): ConfigObject {
  if (!isConfigObject(pricing) || !isConfigObject(pricing[provider]) || !(model in pricing[provider])) {
    throw new InputError("pricing-missing", `No pricing for ${provider}/${model}`);
  }
  const next: ConfigObject = { ...pricing };
  const table = { ...(pricing[provider] as Record<string, unknown>) };
  delete table[model];
  if (Object.keys(table).length === 0) delete next[provider];
  else next[provider] = table;
  return next;
}
