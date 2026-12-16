import type {
  CapabilityFeature,
  CapabilityResult,
  CapabilityStatus,
  ModelCapabilityProfile,
  ModelExecutionMode,
  ModelSelection,
} from "../../domain/model.js";
import { PROVIDER_DEFAULTS, type ProviderId } from "../../domain/modelConfig.js";

const FEATURES: readonly CapabilityFeature[] = [
  "completion",
  "toolCalling",
  "agentExecution",
  "usageReporting",
  "promptCaching",
];

const API_PROVIDERS: ReadonlySet<ProviderId> = new Set([
  "openai", "openrouter", "azure", "vercel", "anthropic", "openai-compatible",
]);

const KNOWN_MODEL_FEATURES: Record<string, Partial<Record<CapabilityFeature, CapabilityStatus>>> = {
  "openai:gpt-4o-mini": { toolCalling: "supported", usageReporting: "supported" },
  "openai:gpt-4o": { toolCalling: "supported", usageReporting: "supported" },
  "openrouter:openai/gpt-4o-mini": { toolCalling: "supported", usageReporting: "supported" },
  "vercel:openai/gpt-4o-mini": { toolCalling: "supported", usageReporting: "supported" },
  "anthropic:claude-sonnet-4-20250514": { toolCalling: "supported", usageReporting: "supported", promptCaching: "supported" },
};

function endpointOf(selection: ModelSelection, provider: ProviderId): string {
  const raw = provider === "azure"
    ? (selection.apiBase ?? "unset")
    : (selection.apiBase ?? PROVIDER_DEFAULTS[provider].baseUrl ?? "unset");
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/$/, "")}`;
  } catch {
    return raw;
  }
}

function defaultEndpoint(provider: ProviderId): string | undefined {
  const raw = PROVIDER_DEFAULTS[provider].baseUrl;
  if (raw === null) return undefined;
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/$/, "")}`;
  } catch {
    return raw;
  }
}

function basic(status: CapabilityStatus, reason?: string): CapabilityResult {
  const result: CapabilityResult = { status, source: "adapter" };
  if (reason !== undefined) result.reason = reason;
  return result;
}

export function resolveProviderCapabilities(
  selection: ModelSelection,
  provider: ProviderId,
  mode: ModelExecutionMode,
): ModelCapabilityProfile {
  const endpointId = endpointOf(selection, provider);
  const model = selection.model ?? PROVIDER_DEFAULTS[provider].model ?? "";
  const isApi = API_PROVIDERS.has(provider);
  const isDefaultEndpoint = defaultEndpoint(provider) === endpointId;
  const knownKey = `${provider}:${model}`;
  const known = KNOWN_MODEL_FEATURES[knownKey];
  const features = {} as Record<CapabilityFeature, CapabilityResult>;

  for (const feature of FEATURES) {
    if (feature === "completion") {
      features[feature] = basic("supported", "provider adapter supports completion");
      continue;
    }
    if (feature === "toolCalling") {
      if (!isApi) {
        features[feature] = basic("unsupported", "provider runs an external agent loop, not turn-based tool calls");
      } else if (known?.toolCalling !== undefined && isDefaultEndpoint) {
        features[feature] = basic(known.toolCalling, "known model and endpoint capability");
      } else {
        features[feature] = basic("unknown", "endpoint/model tool support is not assumed");
      }
      continue;
    }
    if (feature === "agentExecution") {
      features[feature] = basic("unsupported", "no delegated CLI agent capability is registered");
      continue;
    }
    if (feature === "usageReporting") {
      features[feature] = isApi
        ? basic("supported", "adapter normalizes provider usage")
        : basic("unknown", "usage is not reported by the child process contract");
      continue;
    }
    if (provider === "anthropic" && isDefaultEndpoint) {
      features[feature] = known?.promptCaching !== undefined
        ? basic(known.promptCaching, "known model and endpoint cache support")
        : basic("unknown", "model prompt-cache support is not assumed");
    } else {
      features[feature] = basic("unsupported", "prompt caching markers are not implemented by this adapter");
    }
  }

  const overrides = selection.capabilityOverrides;
  if (overrides !== undefined) {
    for (const feature of FEATURES) {
      const override = overrides[feature];
      if (override === undefined) continue;
      const current = features[feature].status;
      if (current === "unsupported") continue;
      if (feature === "completion" && override !== "supported") continue;
      features[feature] = { status: override, source: "config-override" };
    }
  }

  return { provider, model, endpointId, mode, features };
}
