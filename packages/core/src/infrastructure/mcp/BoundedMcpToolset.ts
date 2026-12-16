import type { Clock } from "../../kernel/clock.js";
import { BoundedToolExecutor } from "../../platform/tools/ToolExecutor.js";
import {
  ToolExecutionBudget,
  ToolExecutionError,
  type ToolAuthorizer,
  type ToolExecutionLimits,
  type ToolResult,
  type ToolSet,
} from "../../platform/tools/index.js";
import {
  errorResult,
  type McpTool,
  type McpToolResult,
  type McpToolset,
} from "./contracts.js";

export interface BoundedToolHost {
  name: string;
  version?: string;
  instructions?: string;
  tools: ToolSet;
  authorizer: ToolAuthorizer;
  limits: ToolExecutionLimits;
  scope: unknown;
  maxCalls?: number;
}

export class BoundedMcpToolset implements McpToolset {
  private readonly budget: ToolExecutionBudget;

  constructor(
    private readonly host: BoundedToolHost,
    private readonly executor: BoundedToolExecutor,
    private readonly clock: Clock,
  ) {
    this.budget = new ToolExecutionBudget(host.maxCalls ?? host.limits.maxCalls);
  }

  listTools(): McpTool[] {
    return [...this.host.tools.tools.values()].map((handler) => ({
      name: handler.definition.name,
      description: handler.definition.description,
      inputSchema: handler.definition.inputSchema,
    }));
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolResult> {
    try {
      const outcome = await this.executor.execute(
        {
          call: { id: `mcp-${this.clock.nowMs()}-${Math.random().toString(16).slice(2)}`, name, arguments: args },
          tools: this.host.tools,
          authorizer: this.host.authorizer,
          limits: this.host.limits,
          scope: this.host.scope,
          ...(signal === undefined ? {} : { signal }),
        },
        this.budget,
      );
      return toMcpResult(outcome.result);
    } catch (error) {
      if (error instanceof ToolExecutionError) return errorResult(error.message);
      return errorResult(error instanceof Error ? error.message : "Tool failed");
    }
  }
}

function toMcpResult(result: ToolResult): McpToolResult {
  return {
    content: [{ type: "text", text: result.content }],
    ...(result.structured === undefined ? {} : { structuredContent: result.structured }),
    isError: result.isError === true,
  };
}
