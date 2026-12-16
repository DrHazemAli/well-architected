import type { Scheduler } from "../../core/clock.js";
import {
  ToolExecutionError,
  ToolExecutionBudget,
  type IsolationRunner,
  type ToolExecutionOutcome,
  type ToolExecutionRequest,
  type ToolHandler,
  type ToolResult,
} from "./index.js";

const MAX_JSON_DEPTH = 32;

function encodedBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function assertSafeJson(value: unknown, depth = 0): void {
  if (depth > MAX_JSON_DEPTH) throw new ToolExecutionError("invalid_input", "Tool argument nesting is too deep");
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ToolExecutionError("invalid_input", "Tool arguments must contain finite numbers");
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) assertSafeJson(item, depth + 1);
    return;
  }
  if (typeof value === "object") {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (key.length > 256) throw new ToolExecutionError("invalid_input", "Tool argument key is too long");
      assertSafeJson(item, depth + 1);
    }
    return;
  }
  throw new ToolExecutionError("invalid_input", "Tool arguments must be JSON-serializable");
}

function normalizeResult(result: ToolResult, maxBytes: number): ToolResult {
  const serialized = JSON.stringify(result);
  if (encodedBytes(serialized) > maxBytes) {
    throw new ToolExecutionError("limit", "Tool result exceeds the configured output limit");
  }
  if (result.isError === true) throw new ToolExecutionError("handler_failed", result.content);
  return result;
}

function safeMessage(code: ToolExecutionError["code"], error: unknown): ToolExecutionError {
  if (error instanceof ToolExecutionError) return error;
  return new ToolExecutionError(code, error instanceof Error ? error.message : String(error));
}

async function raceAbort<T>(promise: Promise<T>, signal: AbortSignal, onAbort: () => ToolExecutionError): Promise<T> {
  if (signal.aborted) throw onAbort();
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(onAbort());
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener("abort", abort); resolve(value); },
      (error) => { signal.removeEventListener("abort", abort); reject(error); },
    );
  });
}

export class BoundedToolExecutor {
  constructor(private readonly deps: {
    scheduler: Scheduler;
    isolation: IsolationRunner;
    clock: { nowMs(): number };
  }) {}

  async execute(request: ToolExecutionRequest, budget: ToolExecutionBudget): Promise<ToolExecutionOutcome> {
    const handler = request.tools.tools.get(request.call.name);
    if (handler === undefined) throw new ToolExecutionError("unknown_tool", `Unknown tool "${request.call.name}"`);
    budget.consume();

    let serialized: string;
    try {
      serialized = JSON.stringify(request.call.arguments ?? {});
      if (serialized === undefined) throw new Error("not serializable");
    } catch {
      throw new ToolExecutionError("invalid_input", "Tool arguments are not JSON-serializable");
    }
    if (encodedBytes(serialized) > request.limits.maxInputBytes) {
      throw new ToolExecutionError("limit", "Tool arguments exceed the configured input limit");
    }
    assertSafeJson(request.call.arguments ?? {});

    let input: unknown;
    try {
      input = handler.validateInput(request.call.arguments ?? {});
    } catch (error) {
      throw safeMessage("invalid_input", error);
    }

    const parentSignal = request.signal;
    if (parentSignal?.aborted === true) throw new ToolExecutionError("cancelled", "Tool call cancelled");

    const authorization = await request.authorizer.authorize({
      tool: handler.definition,
      input,
      context: { callId: request.call.id, signal: parentSignal ?? new AbortController().signal, scope: request.scope },
    });
    if (!authorization.allowed) {
      throw new ToolExecutionError("denied", authorization.reason ?? "Tool call denied");
    }

    if (handler.mutatesState) return this.executeMutation(handler, input, request);
    return { committed: false, result: await this.executeReadOnly(handler, input, request) };
  }

  private async executeReadOnly(handler: ToolHandler, input: unknown, request: ToolExecutionRequest): Promise<ToolResult> {
    if (handler.execute === undefined) throw new ToolExecutionError("handler_failed", "Tool has no read-only handler");
    return this.withTimeout(request, async (signal, markTimeout) => {
      try {
        const work = handler.execute!(input, { callId: request.call.id, signal, scope: request.scope });
        const result = await raceAbort(work, signal, () => new ToolExecutionError(markTimeout() ? "timeout" : "cancelled", "Tool call aborted"));
        if (signal.aborted) throw new ToolExecutionError(markTimeout() ? "timeout" : "cancelled", "Tool call aborted");
        return normalizeResult(result, request.limits.maxOutputBytes);
      } catch (error) {
        if (error instanceof ToolExecutionError) throw error;
        throw safeMessage(markTimeout() ? "timeout" : signal.aborted ? "cancelled" : "handler_failed", error);
      }
    });
  }

  private async executeMutation(handler: ToolHandler, input: unknown, request: ToolExecutionRequest): Promise<ToolExecutionOutcome> {
    if (handler.prepare === undefined || handler.commit === undefined) {
      throw new ToolExecutionError("handler_failed", "Mutating tool lacks isolated preparation or commit");
    }
    return this.withTimeout(request, async (signal, markTimeout) => {
      let isolation;
      try {
        isolation = await this.deps.isolation.run(handler.prepare!, input, signal);
      } catch (error) {
        if (signal.aborted) throw new ToolExecutionError(markTimeout() ? "timeout" : "cancelled", "Tool preparation terminated");
        throw safeMessage("handler_failed", error);
      }
      if (signal.aborted) throw new ToolExecutionError(markTimeout() ? "timeout" : "cancelled", "Tool preparation aborted");
      if (!isolation.ok) throw new ToolExecutionError("handler_failed", isolation.error ?? "Tool preparation failed");
      let mutationJson: string;
      try {
        mutationJson = JSON.stringify(isolation.value);
      } catch {
        throw new ToolExecutionError("handler_failed", "Prepared mutation is not serializable");
      }
      if (encodedBytes(mutationJson) > request.limits.maxOutputBytes) {
        throw new ToolExecutionError("limit", "Prepared mutation exceeds the configured limit");
      }
      // Commit admission: once admitted, the mutation is no longer timeout-cancellable.
      if (signal.aborted) throw new ToolExecutionError(markTimeout() ? "timeout" : "cancelled", "Tool commit denied after cancellation");
      let result: ToolResult;
      try {
        result = await handler.commit!(input, isolation.value, {
          callId: request.call.id,
          signal,
          scope: request.scope,
        });
      } catch (error) {
        throw safeMessage("commit_failed", error);
      }
      const normalized = normalizeResult(result, request.limits.maxOutputBytes);
      return { result: normalized, committed: true };
    });
  }

  private async withTimeout<T>(
    request: ToolExecutionRequest,
    body: (signal: AbortSignal, markTimeout: () => boolean) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    let timedOut = false;
    const onParentAbort = (): void => controller.abort();
    if (request.signal?.aborted === true) controller.abort();
    else request.signal?.addEventListener("abort", onParentAbort, { once: true });
    const timer = this.deps.scheduler.schedule(request.limits.timeoutMs, () => {
      timedOut = true;
      controller.abort();
    });
    try {
      return await body(controller.signal, () => timedOut);
    } finally {
      timer.cancel();
      request.signal?.removeEventListener("abort", onParentAbort);
    }
  }
}

