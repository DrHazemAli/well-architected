import { accessSync, constants } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

import { CheckFailure, InputError } from "../../core/errors.js";
import { redactText, truncateBytes } from "../../core/text.js";
import type { Environment } from "../../core/environment.js";
import type {
  BackendDescriptor,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ModelSelection,
} from "../../domain/model.js";
import type { ProcessRunner } from "../process/NodeProcessRunner.js";
import { AgentProvider, ClaudeProvider, CodexProvider } from "./AgentProviders.js";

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
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

interface ProviderDefaults {
  label: string;
  credentialEnv: string | null;
  baseUrl: string | null;
  model: string | null;
  kind: "model" | "agent";
}

const DEFAULTS: Record<ProviderId, ProviderDefaults> = {
  openai: {
    label: "OpenAI",
    credentialEnv: "OPENAI_API_KEY",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    kind: "model",
  },
  openrouter: {
    label: "OpenRouter",
    credentialEnv: "OPENROUTER_API_KEY",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    kind: "model",
  },
  azure: {
    label: "Azure OpenAI",
    credentialEnv: "AZURE_OPENAI_API_KEY",
    baseUrl: null,
    model: null,
    kind: "model",
  },
  vercel: {
    label: "Vercel AI Gateway",
    credentialEnv: "AI_GATEWAY_API_KEY",
    baseUrl: "https://ai-gateway.vercel.sh/v1",
    model: "openai/gpt-4o-mini",
    kind: "model",
  },
  anthropic: {
    label: "Anthropic",
    credentialEnv: "ANTHROPIC_API_KEY",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-20250514",
    kind: "model",
  },
  "openai-compatible": {
    label: "OpenAI-compatible endpoint",
    credentialEnv: "WA_API_KEY",
    baseUrl: null,
    model: null,
    kind: "model",
  },
  codex: {
    label: "Codex CLI",
    credentialEnv: null,
    baseUrl: null,
    model: null,
    kind: "agent",
  },
  claude: {
    label: "Claude Code CLI",
    credentialEnv: null,
    baseUrl: null,
    model: null,
    kind: "agent",
  },
  agent: {
    label: "Configured agent executable",
    credentialEnv: null,
    baseUrl: null,
    model: null,
    kind: "agent",
  },
};

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

export function findExecutable(name: string, env: Environment): string | undefined {
  if (name.includes("/") || isAbsolute(name)) {
    try {
      accessSync(name, constants.X_OK);
      return name;
    } catch {
      return undefined;
    }
  }
  const pathValue = env.get("PATH") ?? "";
  for (const directory of pathValue.split(delimiter)) {
    if (directory === "") continue;
    const candidate = join(directory, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return undefined;
}

function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "::1" ||
    hostname === "[::1]" ||
    hostname === "0.0.0.0" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname)
  );
}

export function validateEndpoint(raw: string, allowLoopbackHttp: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InputError("invalid-url", `Invalid API endpoint "${raw}"`);
  }
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && allowLoopbackHttp && isLoopback(url.hostname)) return url;
  throw new InputError(
    "insecure-endpoint",
    "Model endpoints must use HTTPS, or HTTP on a loopback host",
  );
}

class OpenAiCompatibleProvider implements ModelProvider {
  readonly id: string;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly azure: boolean;

  constructor(
    id: string,
    model: string,
    baseUrl: string,
    apiKey: string | undefined,
    azure = false,
  ) {
    this.id = id;
    this.model = model;
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.azure = azure;
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    const url = this.azure
      ? `${this.baseUrl.replace(/\/$/, "")}/openai/deployments/${encodeURIComponent(this.model)}/chat/completions?api-version=${encodeURIComponent(process.env.WA_AZURE_API_VERSION ?? "2024-10-21")}`
      : `${this.baseUrl.replace(/\/$/, "")}/chat/completions`;

    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.apiKey !== undefined) {
      if (this.azure) headers["api-key"] = this.apiKey;
      else headers.authorization = `Bearer ${this.apiKey}`;
    }
    if (this.id === "openrouter") headers["x-title"] = "well-architected-cli";

    const messages: Array<{ role: string; content: string }> = [];
    if (request.system !== undefined) messages.push({ role: "system", content: request.system });
    messages.push({ role: "user", content: request.prompt });
    const body: Record<string, unknown> = {
      model: this.model,
      messages,
      max_tokens: request.maxTokens ?? 1024,
    };
    if (request.temperature !== undefined) body.temperature = request.temperature;

    const response = await this.post(url, headers, body, signal);
    const payload = response as {
      choices?: Array<{ message?: { content?: unknown } }>;
      error?: { message?: unknown };
    };
    const content = payload.choices?.[0]?.message?.content;
    const text = typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .map((part) => (typeof part === "object" && part !== null && "text" in part ? String(part.text) : ""))
            .join("")
        : "";
    if (text.trim() === "") {
      throw new CheckFailure("model-empty", `${this.id} returned an empty completion`);
    }
    return { text, model: this.model, provider: this.id };
  }

  private async post(
    url: string,
    headers: Record<string, string>,
    body: unknown,
    signal: AbortSignal | undefined,
  ): Promise<unknown> {
    const response = await fetchWithTimeout(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new CheckFailure(
        "model-request",
        `${this.id} request failed with status ${response.status}${summarise(text)}`,
      );
    }
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new CheckFailure("model-response", `${this.id} returned invalid JSON`);
    }
  }
}

class AnthropicProvider implements ModelProvider {
  readonly id = "anthropic";
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(model: string, baseUrl: string, apiKey: string) {
    this.model = model;
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: request.maxTokens ?? 1024,
      messages: [{ role: "user", content: request.prompt }],
    };
    if (request.system !== undefined) body.system = request.system;
    if (request.temperature !== undefined) body.temperature = request.temperature;

    const response = await fetchWithTimeout(`${this.baseUrl.replace(/\/$/, "")}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new CheckFailure(
        "model-request",
        `anthropic request failed with status ${response.status}${summarise(text)}`,
      );
    }
    let payload: { content?: Array<{ type?: string; text?: string }> };
    try {
      payload = (await response.json()) as typeof payload;
    } catch {
      throw new CheckFailure("model-response", "anthropic returned invalid JSON");
    }
    const text = (payload.content ?? [])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("");
    if (text.trim() === "") throw new CheckFailure("model-empty", "anthropic returned an empty completion");
    return { text, model: this.model, provider: this.id };
  }
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const timeout = AbortSignal.timeout(120_000);
  const signal = init.signal === undefined || init.signal === null
    ? timeout
    : AbortSignal.any([init.signal, timeout]);
  try {
    return await fetch(url, { ...init, signal });
  } catch (error) {
    if (timeout.aborted) {
      throw new CheckFailure("model-timeout", "Model request timed out after 120 seconds");
    }
    if (init.signal?.aborted === true) throw error;
    throw new CheckFailure(
      "model-network",
      `Model request failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function summarise(raw: string): string {
  if (raw.trim() === "") return "";
  const redacted = redactText(raw);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: unknown } };
    if (typeof parsed.error?.message === "string") {
      return `: ${truncateBytes(parsed.error.message, 300).text}`;
    }
  } catch {
    // fall through to a bounded body preview
  }
  return `: ${truncateBytes(redacted, 300).text}`;
}

export class ModelProviderFactory {
  constructor(
    private readonly env: Environment,
    private readonly runner: ProcessRunner,
  ) {}

  select(selection: ModelSelection): ProviderId {
    const provider = selection.provider.trim();
    if (!isProviderId(provider)) {
      throw new InputError(
        "provider",
        `Unknown provider "${provider}". Choose ${PROVIDER_IDS.join(", ")}.`,
      );
    }
    return provider;
  }

  create(selection: ModelSelection): ModelProvider {
    const provider = this.select(selection);
    const defaults = DEFAULTS[provider];

    if (provider === "codex") {
      return new CodexProvider(this.runner, selection.model ?? this.env.get("WA_MODEL") ?? "codex-default");
    }
    if (provider === "claude") {
      return new ClaudeProvider(this.runner, selection.model ?? this.env.get("WA_MODEL") ?? "claude-default");
    }
    if (provider === "agent") return new AgentProvider(this.env, this.runner);

    const model = selection.model ?? this.env.get("WA_MODEL") ?? defaults.model;
    if (model === undefined || model === null || model.trim() === "") {
      throw new InputError("model", `Set --model for provider ${provider}`);
    }

    const keyEnv = selection.keyEnv ?? this.env.get("WA_MODEL_KEY_ENV") ?? defaults.credentialEnv;
    const apiKey = keyEnv === null || keyEnv === undefined ? undefined : this.env.get(keyEnv);
    let baseRaw = selection.apiBase ?? this.env.get("WA_API_BASE_URL") ?? defaults.baseUrl ?? undefined;

    if (provider === "azure") {
      baseRaw = selection.apiBase ?? this.env.get("AZURE_OPENAI_ENDPOINT") ?? undefined;
      if (baseRaw === undefined || baseRaw.trim() === "") {
        throw new InputError("credential", "Set AZURE_OPENAI_ENDPOINT or --api-base for Azure OpenAI");
      }
      if (apiKey === undefined || apiKey.trim() === "") {
        throw new InputError("credential", `Set ${keyEnv ?? "AZURE_OPENAI_API_KEY"} for Azure OpenAI`);
      }
      const base = validateEndpoint(baseRaw, true).toString().replace(/\/$/, "");
      return new OpenAiCompatibleProvider(provider, model, base, apiKey, true);
    }

    if (baseRaw === undefined || baseRaw.trim() === "") {
      throw new InputError("api-base", `Set --api-base for provider ${provider}`);
    }
    // Loopback HTTP is the standard path for locally hosted models. Remote
    // endpoints still have to use HTTPS.
    const base = validateEndpoint(baseRaw, true).toString().replace(/\/$/, "");

    const keyRequired = provider !== "openai-compatible" || !isLoopback(new URL(base).hostname);
    if (keyRequired && (apiKey === undefined || apiKey.trim() === "")) {
      throw new InputError("credential", `Set ${keyEnv ?? "the provider API key"} in the environment`);
    }

    if (provider === "anthropic" && apiKey !== undefined) {
      return new AnthropicProvider(model, base, apiKey);
    }
    return new OpenAiCompatibleProvider(provider, model, base, apiKey);
  }

  catalog(): BackendDescriptor[] {
    const backends: BackendDescriptor[] = PROVIDER_IDS.map((id): BackendDescriptor => {
      const defaults = DEFAULTS[id];
      const keyEnv = this.env.get("WA_MODEL_KEY_ENV") ?? defaults.credentialEnv;
      const hasKey = keyEnv === null ? true : (this.env.get(keyEnv) ?? "").trim() !== "";
      let available = hasKey;
      let detail = hasKey ? "ready" : `set ${keyEnv ?? "credentials"}`;

      if (id === "azure") {
        const endpoint = this.env.get("AZURE_OPENAI_ENDPOINT");
        available = hasKey && (endpoint ?? "").trim() !== "";
        detail = available ? "ready" : `set ${keyEnv ?? "AZURE_OPENAI_API_KEY"} and AZURE_OPENAI_ENDPOINT`;
      } else if (id === "openai-compatible") {
        available = (this.env.get("WA_API_BASE_URL") ?? "").trim() !== "";
        detail = available ? "endpoint configured" : "set WA_API_BASE_URL or --api-base";
      } else if (id === "codex") {
        available = findExecutable("codex", this.env) !== undefined;
        detail = available ? "codex on PATH" : "install codex";
      } else if (id === "claude") {
        available = findExecutable("claude", this.env) !== undefined;
        detail = available ? "claude on PATH" : "install Claude Code";
      } else if (id === "agent") {
        const command = this.env.get("WA_MODEL_AGENT_COMMAND");
        available = command !== undefined && command.trim() !== "" && findExecutable(command, this.env) !== undefined;
        detail = available ? "WA_MODEL_AGENT_COMMAND configured" : "set WA_MODEL_AGENT_COMMAND";
      }

      return {
        id,
        kind: defaults.kind,
        label: defaults.label,
        credentialEnv: keyEnv,
        defaultModel: defaults.model,
        available,
        detail,
      };
    });
    backends.push({
      id: "offline",
      kind: "offline",
      label: "Offline handoff",
      credentialEnv: null,
      defaultModel: null,
      available: true,
      detail: "no network; captures Git state",
    });
    return backends;
  }
}
