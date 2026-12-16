import type { Scheduler } from "../../kernel/clock.js";

export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export interface ToolResult {
  content: string;
  structured?: JsonValue;
  isError?: boolean;
}

export interface ToolCallContext {
  callId: string;
  signal: AbortSignal;
  readonly scope: unknown;
}

export interface ToolAuthorizationRequest {
  tool: ToolDefinition;
  input: unknown;
  context: ToolCallContext;
}

export interface ToolAuthorizationDecision {
  allowed: boolean;
  reason?: string;
}

export interface ToolAuthorizer {
  authorize(request: ToolAuthorizationRequest): Promise<ToolAuthorizationDecision> | ToolAuthorizationDecision;
}

export interface IsolatedTaskSpec {
  moduleUrl: string;
  exportName: string;
}

export interface ToolHandler<TInput = unknown> {
  readonly definition: ToolDefinition;
  readonly mutatesState: boolean;
  validateInput(value: unknown): TInput;
  /** Read-only or cooperative handler. Mutating handlers must use prepare + commit instead. */
  execute?(input: TInput, context: ToolCallContext): Promise<ToolResult>;
  /** Worker-loaded preparation function returning a serializable mutation. */
  prepare?: IsolatedTaskSpec;
  /** Trusted-parent commit, called only after preparation succeeds and admission checks pass. */
  commit?(input: TInput, mutation: unknown, context: ToolCallContext): Promise<ToolResult>;
}

export interface ToolSet {
  readonly tools: ReadonlyMap<string, ToolHandler>;
}

export interface ToolExecutionLimits {
  maxInputBytes: number;
  maxOutputBytes: number;
  timeoutMs: number;
  maxCalls: number;
}

export interface ToolExecutionRequest {
  call: ToolCall;
  tools: ToolSet;
  authorizer: ToolAuthorizer;
  limits: ToolExecutionLimits;
  scope: unknown;
  signal?: AbortSignal;
}

export type ToolErrorCode =
  | "unknown_tool"
  | "invalid_input"
  | "denied"
  | "limit"
  | "cancelled"
  | "timeout"
  | "handler_failed"
  | "commit_failed";

export class ToolExecutionError extends Error {
  constructor(
    readonly code: ToolErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ToolExecutionError";
  }
}

export interface IsolationResult {
  ok: boolean;
  value?: unknown;
  error?: string;
}

export interface IsolationRunner {
  run(spec: IsolatedTaskSpec, input: unknown, signal: AbortSignal): Promise<IsolationResult>;
}

export interface ToolExecutionOutcome {
  result: ToolResult;
  committed: boolean;
}

export class ToolExecutionBudget {
  private used = 0;

  constructor(private readonly maxCalls: number) {}

  consume(): void {
    if (this.used >= this.maxCalls) {
      throw new ToolExecutionError("limit", "Tool call budget exhausted");
    }
    this.used += 1;
  }
}

export interface ToolExecutionDependencies {
  scheduler: Scheduler;
  isolation: IsolationRunner;
  clock: { nowMs(): number };
}
