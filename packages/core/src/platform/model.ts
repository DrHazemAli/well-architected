export interface ModelRequest {
  prompt: string;
  system?: string;
  maxTokens?: number;
  temperature?: number;
  promptCache?: PromptCacheMode;
}

export interface ModelResponse {
  text: string;
  model: string;
  provider: string;
  usage?: ModelUsage;
  stopReason?: ModelStopReason;
}

export interface ModelProvider {
  readonly id: string;
  readonly model: string;
  complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse>;
}

export interface ModelSelection {
  provider: string;
  model?: string;
  apiBase?: string;
  keyEnv?: string;
  apiVersion?: string;
  capabilityOverrides?: CapabilityOverrides;
  /** Project context used for project-level config and usage pricing. */
  projectRoot?: string;
}

export interface BackendDescriptor {
  id: string;
  kind: "model" | "agent" | "offline";
  label: string;
  credentialEnv: string | null;
  defaultModel: string | null;
  available: boolean;
  detail: string;
}

export interface ModelProviderRegistry {
  create(selection: ModelSelection): ModelProvider;
  catalog(): BackendDescriptor[];
  resolveCapabilities(selection: ModelSelection, mode: ModelExecutionMode): Promise<ModelCapabilityProfile>;
}

export type PromptCacheMode = "off" | "auto";

export interface ModelUsage {
  /** Uncached input tokens. Cache reads and writes are reported separately. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  requests: number;
  providerCostUsd?: number;
  actualModel?: string;
}

export type ModelStopReason = "end_turn" | "tool_use" | "max_tokens" | "refusal" | "other";

export interface ModelToolSpec {
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
}

export interface ModelToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export type ModelMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: readonly ModelToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string; isError?: boolean };

export interface ModelTurnRequest {
  messages: readonly ModelMessage[];
  tools?: readonly ModelToolSpec[];
  toolChoice?: "auto" | "none" | "required";
  maxTokens?: number;
  temperature?: number;
  promptCache?: PromptCacheMode;
}

export interface ModelTurnResponse {
  text: string;
  toolCalls: readonly ModelToolCall[];
  stopReason: ModelStopReason;
  model: string;
  provider: string;
  usage?: ModelUsage;
}

export interface AgentToolHost {
  readonly name: string;
  readonly tools: readonly ModelToolSpec[];
  readonly command: {
    command: string;
    args: readonly string[];
    env?: Readonly<Record<string, string>>;
  };
}

export interface DelegatedAgentRequest {
  systemPrompt?: string;
  prompt: string;
  toolHost: AgentToolHost;
  cwd?: string;
  maxTurns?: number;
}

export interface DelegatedAgentResult {
  text: string;
  model: string;
  provider: string;
  usage?: ModelUsage;
}

export interface ToolCallingModel extends ModelProvider {
  turn(request: ModelTurnRequest, signal?: AbortSignal): Promise<ModelTurnResponse>;
}

export interface DelegatedAgentModel extends ModelProvider {
  runAgent(request: DelegatedAgentRequest, signal?: AbortSignal): Promise<DelegatedAgentResult>;
}

export type CapabilityStatus = "supported" | "unsupported" | "unknown";
export type ModelExecutionMode = "completion" | "tool-calling" | "delegated-agent";
export type CapabilityFeature = "completion" | "toolCalling" | "agentExecution" | "usageReporting" | "promptCaching";

export interface CapabilityResult {
  status: CapabilityStatus;
  source: "adapter" | "config-override" | "unknown";
  reason?: string;
}

export interface ModelCapabilityProfile {
  provider: string;
  model: string;
  endpointId: string;
  mode: ModelExecutionMode;
  features: Record<CapabilityFeature, CapabilityResult>;
}

export type CapabilityOverrides = Partial<Record<CapabilityFeature, CapabilityStatus>>;
