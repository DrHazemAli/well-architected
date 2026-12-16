import { accessSync, constants } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

import { CheckFailure, InputError } from "../../kernel/errors.js";
import { redactText, truncateBytes } from "../../kernel/text.js";
import type { Environment } from "../../platform/environment.js";
import type {
  BackendDescriptor,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ModelSelection,
  ModelProviderRegistry,
  ModelCapabilityProfile,
  ModelExecutionMode,
  ModelUsage,
  ModelTurnRequest,
  ModelTurnResponse,
  ToolCallingModel,
} from "../../platform/model.js";
import type { ProcessLauncher, ProcessRunner } from "../../platform/process.js";
import { isProviderId, PROVIDER_DEFAULTS, PROVIDER_IDS, type ProviderId } from "../../platform/modelConfig.js";
export { PROVIDER_IDS, type ProviderId, isProviderId } from "../../platform/modelConfig.js";
import { AgentProvider, ClaudeProvider, CodexProvider, probeCliCapabilities } from "./AgentProviders.js";
import { OpenCodeProvider } from "./OpenCodeProvider.js";
import { resolveProviderCapabilities } from "../../platform/capabilities.js";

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

class OpenAiCompatibleProvider implements ToolCallingModel {
  readonly id: string;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly azure: boolean;
  private readonly apiVersion: string;

  constructor(
    id: string,
    model: string,
    baseUrl: string,
    apiKey: string | undefined,
    azure = false,
    apiVersion = "2024-10-21",
  ) {
    this.id = id;
    this.model = model;
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.azure = azure;
    this.apiVersion = apiVersion;
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    const url = this.azure
      ? `${this.baseUrl.replace(/\/$/, "")}/openai/deployments/${encodeURIComponent(this.model)}/chat/completions?api-version=${encodeURIComponent(this.apiVersion)}`
      : `${this.baseUrl.replace(/\/$/, "")}/chat/completions`;

    const messages: Array<{ role: string; content: string }> = [];
    if (request.system !== undefined) messages.push({ role: "system", content: request.system });
    messages.push({ role: "user", content: request.prompt });
    const body: Record<string, unknown> = {
      model: this.model,
      messages,
      max_tokens: request.maxTokens ?? 1024,
    };
    if (request.temperature !== undefined) body.temperature = request.temperature;

    const response = await this.post(url, this.headers(), body, signal);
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
    const usage = parseOpenAiUsage((payload as { usage?: unknown }).usage);
    return { text, model: this.model, provider: this.id, ...(usage === undefined ? {} : { usage }) };
  }

  async turn(request: ModelTurnRequest, signal?: AbortSignal): Promise<ModelTurnResponse> {
    const messages = request.messages.map((message) => {
      if (message.role === "assistant" && message.toolCalls !== undefined) {
        return {
          role: "assistant",
          content: message.content,
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
          })),
        };
      }
      if (message.role === "tool") {
        return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
      }
      return { role: message.role, content: message.content };
    });
    const body: Record<string, unknown> = { model: this.model, messages, max_tokens: request.maxTokens ?? 1024 };
    if (request.temperature !== undefined) body.temperature = request.temperature;
    if (request.tools !== undefined && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
      }));
      if (request.toolChoice !== undefined) body.tool_choice = request.toolChoice;
    }
    const url = this.azure
      ? `${this.baseUrl.replace(/\/$/, "")}/openai/deployments/${encodeURIComponent(this.model)}/chat/completions?api-version=${encodeURIComponent(this.apiVersion)}`
      : `${this.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const payload = await this.post(url, this.headers(), body, signal) as {
      choices?: Array<{ message?: { content?: unknown; tool_calls?: Array<{ id?: unknown; function?: { name?: unknown; arguments?: unknown } }> }; finish_reason?: unknown }>;
      usage?: unknown;
    };
    const message = payload.choices?.[0]?.message;
    const toolCalls = (message?.tool_calls ?? []).flatMap((call) => {
      if (typeof call.id !== "string" || typeof call.function?.name !== "string") return [];
      let args: unknown = {};
      if (typeof call.function.arguments === "string") {
        try { args = JSON.parse(call.function.arguments); } catch { args = {}; }
      }
      return [{ id: call.id, name: call.function.name, arguments: args }];
    });
    const text = typeof message?.content === "string" ? message.content : "";
    const finish = payload.choices?.[0]?.finish_reason;
    const stopReason = toolCalls.length > 0 ? "tool_use" : finish === "length" ? "max_tokens" : "end_turn";
    const usage = parseOpenAiUsage(payload.usage);
    return { text, toolCalls, stopReason, model: this.model, provider: this.id, ...(usage === undefined ? {} : { usage }) };
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.apiKey !== undefined) {
      if (this.azure) headers["api-key"] = this.apiKey;
      else headers.authorization = `Bearer ${this.apiKey}`;
    }
    if (this.id === "openrouter") headers["x-title"] = "well-architected-cli";
    return headers;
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

class AnthropicProvider implements ToolCallingModel {
  readonly id = "anthropic";
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private cacheUnsupported = false;

  constructor(model: string, baseUrl: string, apiKey: string) {
    this.model = model;
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
  }

  async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    const withCache = request.promptCache === "auto" && !this.cacheUnsupported;
    let response = await this.postAnthropic(this.requestBody(request, withCache), signal);
    if (!response.ok && withCache && (response.status === 400 || response.status === 422)) {
      await response.text().catch(() => "");
      this.cacheUnsupported = true;
      response = await this.postAnthropic(this.requestBody(request, false), signal);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new CheckFailure(
        "model-request",
        `anthropic request failed with status ${response.status}${summarise(text)}`,
      );
    }
    let payload: { content?: Array<{ type?: string; text?: string }>; usage?: unknown };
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
    const usage = parseAnthropicUsage(payload.usage);
    return { text, model: this.model, provider: this.id, ...(usage === undefined ? {} : { usage }) };
  }

  private requestBody(request: ModelRequest, cache: boolean): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: request.maxTokens ?? 1024,
      messages: [{ role: "user", content: request.prompt }],
    };
    if (request.system !== undefined) {
      body.system = cache
        ? [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }]
        : request.system;
    }
    if (request.temperature !== undefined) body.temperature = request.temperature;
    return body;
  }

  private postAnthropic(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    return fetchWithTimeout(`${this.baseUrl.replace(/\/$/, "")}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
  }

  async turn(request: ModelTurnRequest, signal?: AbortSignal): Promise<ModelTurnResponse> {
    const system = request.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
    const messages: Array<Record<string, unknown>> = [];
    for (const message of request.messages) {
      if (message.role === "system") continue;
      if (message.role === "assistant") {
        const content: Array<Record<string, unknown>> = [];
        if (message.content !== "") content.push({ type: "text", text: message.content });
        for (const call of message.toolCalls ?? []) content.push({ type: "tool_use", id: call.id, name: call.name, input: call.arguments ?? {} });
        if (content.length > 0) messages.push({ role: "assistant", content });
      } else if (message.role === "tool") {
        messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: message.toolCallId, content: message.content, ...(message.isError ? { is_error: true } : {}) }] });
      } else {
        messages.push({ role: "user", content: message.content });
      }
    }
    const body: Record<string, unknown> = { model: this.model, max_tokens: request.maxTokens ?? 1024, messages };
    if (system !== "") body.system = system;
    if (request.temperature !== undefined) body.temperature = request.temperature;
    if (request.tools !== undefined && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema }));
      if (request.toolChoice !== undefined) body.tool_choice = { type: request.toolChoice === "required" ? "any" : request.toolChoice };
    }
    const response = await this.postAnthropic(body, signal);
    if (!response.ok) throw new CheckFailure("model-request", `anthropic request failed with status ${response.status}${summarise(await response.text().catch(() => ""))}`);
    const payload = await response.json() as { content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }>; stop_reason?: string; usage?: unknown };
    const text = (payload.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text ?? "").join("");
    const toolCalls = (payload.content ?? []).flatMap((b) => b.type === "tool_use" && typeof b.id === "string" && typeof b.name === "string"
      ? [{ id: b.id, name: b.name, arguments: b.input ?? {} }] : []);
    const stopReason = toolCalls.length > 0 || payload.stop_reason === "tool_use" ? "tool_use" : payload.stop_reason === "max_tokens" ? "max_tokens" : "end_turn";
    const usage = parseAnthropicUsage(payload.usage);
    return { text, toolCalls, stopReason, model: this.model, provider: this.id, ...(usage === undefined ? {} : { usage }) };
  }
}

function parseOpenAiUsage(raw: unknown): ModelUsage | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const u = raw as Record<string, unknown>;
  const input = typeof u.prompt_tokens === "number" ? u.prompt_tokens : typeof u.input_tokens === "number" ? u.input_tokens : undefined;
  const output = typeof u.completion_tokens === "number" ? u.completion_tokens : typeof u.output_tokens === "number" ? u.output_tokens : undefined;
  if (input === undefined || output === undefined) return undefined;
  const details = typeof u.prompt_tokens_details === "object" && u.prompt_tokens_details !== null ? u.prompt_tokens_details as Record<string, unknown> : {};
  const cached = typeof details.cached_tokens === "number" ? details.cached_tokens : undefined;
  const uncachedInput = Math.max(0, input - (cached ?? 0));
  return { inputTokens: uncachedInput, outputTokens: output, requests: 1, ...(cached === undefined ? {} : { cacheReadTokens: cached }) };
}

function parseAnthropicUsage(raw: unknown): ModelUsage | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const u = raw as Record<string, unknown>;
  if (typeof u.input_tokens !== "number" || typeof u.output_tokens !== "number") return undefined;
  return {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    requests: 1,
    ...(typeof u.cache_read_input_tokens === "number" ? { cacheReadTokens: u.cache_read_input_tokens } : {}),
    ...(typeof u.cache_creation_input_tokens === "number" ? { cacheWriteTokens: u.cache_creation_input_tokens } : {}),
  };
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

export class ModelProviderFactory implements ModelProviderRegistry {
  constructor(
    private readonly env: Environment,
    private readonly runner: ProcessRunner & Partial<ProcessLauncher>,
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
    const defaults = PROVIDER_DEFAULTS[provider];

    if (provider === "codex") {
      return new CodexProvider(this.runner, selection.model ?? "codex-default", this.env);
    }
    if (provider === "claude") {
      return new ClaudeProvider(this.runner, selection.model ?? "claude-default");
    }
    if (provider === "agent") return new AgentProvider(this.env, this.runner);
    if (provider === "opencode") return new OpenCodeProvider(this.runner, selection.model ?? "opencode-default");

    const model = selection.model ?? defaults.model ?? undefined;
    if (model === undefined || model === null || model.trim() === "") {
      throw new InputError("model", `Set --model for provider ${provider}`);
    }

    const keyEnv = selection.keyEnv ?? defaults.credentialEnv ?? undefined;
    const apiKey = keyEnv === null || keyEnv === undefined ? undefined : this.env.get(keyEnv);
    let baseRaw = selection.apiBase ?? defaults.baseUrl ?? undefined;

    if (provider === "azure") {
      baseRaw = selection.apiBase ?? undefined;
      if (baseRaw === undefined || baseRaw.trim() === "") {
        throw new InputError("credential", "Set AZURE_OPENAI_ENDPOINT or --api-base for Azure OpenAI");
      }
      if (apiKey === undefined || apiKey.trim() === "") {
        throw new InputError("credential", `Set ${keyEnv ?? "AZURE_OPENAI_API_KEY"} for Azure OpenAI`);
      }
      const base = validateEndpoint(baseRaw, true).toString().replace(/\/$/, "");
      return new OpenAiCompatibleProvider(provider, model, base, apiKey, true, selection.apiVersion ?? "2024-10-21");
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

  async resolveCapabilities(selection: ModelSelection, mode: ModelExecutionMode): Promise<ModelCapabilityProfile> {
    const provider = this.select(selection);
    const profile = resolveProviderCapabilities(selection, provider, mode);
    if (provider === "claude" || provider === "codex" || provider === "opencode") {
      const probed = await probeCliCapabilities(provider, this.runner);
      profile.features.agentExecution = probed.agentExecution;
      profile.features.usageReporting = probed.usageReporting;
    }
    return profile;
  }

  catalog(): BackendDescriptor[] {
    const backends: BackendDescriptor[] = PROVIDER_IDS.map((id): BackendDescriptor => {
      const defaults = PROVIDER_DEFAULTS[id];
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
