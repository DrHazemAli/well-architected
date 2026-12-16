import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { redactText } from "../../core/text.js";
import {
  errorResult,
  McpInvalidParamsError,
  type McpServerDescriptor,
  type McpToolset,
} from "./contracts.js";

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

export interface StdioMcpServerOptions {
  descriptor: McpServerDescriptor;
  tools: McpToolset;
  input?: Readable;
  output?: Writable;
  onToolsListed?: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reusable line-delimited MCP stdio protocol server with no feature-specific handlers. */
export class StdioMcpServer {
  private readonly input: Readable;
  private readonly output: Writable;

  constructor(private readonly options: StdioMcpServerOptions) {
    this.input = options.input ?? process.stdin;
    this.output = options.output ?? process.stdout;
  }

  async run(): Promise<void> {
    const lifetime = new AbortController();
    const lines = createInterface({ input: this.input, crlfDelay: Infinity });
    try {
      for await (const line of lines) {
        if (line.trim() === "") continue;
        let request: JsonRpcRequest;
        try {
          request = JSON.parse(line) as JsonRpcRequest;
        } catch {
          await this.respond(null, undefined, { code: -32700, message: "Parse error" });
          continue;
        }
        await this.dispatch(request, lifetime.signal);
      }
    } finally {
      lifetime.abort();
    }
  }

  private async dispatch(request: JsonRpcRequest, signal: AbortSignal): Promise<void> {
    if (request.jsonrpc !== "2.0" || typeof request.method !== "string") {
      await this.respond(request.id ?? null, undefined, { code: -32600, message: "Invalid Request" });
      return;
    }
    const id = request.id;
    const isNotification = id === undefined;
    try {
      switch (request.method) {
        case "initialize":
          if (!isNotification) {
            await this.respond(id, {
              protocolVersion: this.options.descriptor.protocolVersion ?? DEFAULT_PROTOCOL_VERSION,
              capabilities: { tools: {} },
              serverInfo: { name: this.options.descriptor.name, version: this.options.descriptor.version },
              instructions: this.options.descriptor.instructions,
            });
          }
          return;
        case "notifications/initialized":
        case "initialized":
          return;
        case "ping":
          if (!isNotification) await this.respond(id, {});
          return;
        case "tools/list":
          if (!isNotification) {
            await this.respond(id, { tools: this.options.tools.listTools() });
            this.options.onToolsListed?.();
          }
          return;
        case "tools/call":
          if (!isNotification) await this.callTool(id, request.params, signal);
          return;
        default:
          if (!isNotification) await this.respond(id, undefined, { code: -32601, message: "Method not found" });
      }
    } catch (error) {
      if (!isNotification) {
        await this.respond(id, undefined, {
          code: -32603,
          message: error instanceof Error ? redactText(error.message) : "Internal error",
        });
      }
    }
  }

  private async callTool(id: unknown, rawParams: unknown, signal: AbortSignal): Promise<void> {
    if (!isRecord(rawParams) || typeof rawParams.name !== "string") {
      await this.respond(id, undefined, { code: -32602, message: "Invalid tool call params" });
      return;
    }
    const args = isRecord(rawParams.arguments) ? rawParams.arguments : {};
    try {
      const result = await this.options.tools.callTool(rawParams.name, args, signal);
      await this.respond(id, result);
    } catch (error) {
      if (error instanceof McpInvalidParamsError) {
        await this.respond(id, undefined, { code: -32602, message: error.message });
        return;
      }
      await this.respond(id, errorResult(error instanceof Error ? redactText(error.message) : "Tool failed"));
    }
  }

  private async respond(id: unknown, result?: unknown, error?: unknown): Promise<void> {
    if (id === undefined) return;
    const payload: Record<string, unknown> = { jsonrpc: "2.0", id };
    if (error !== undefined) payload.error = error;
    else payload.result = result;
    await new Promise<void>((resolve) => {
      this.output.write(`${JSON.stringify(payload)}\n`, () => resolve());
    });
  }
}
