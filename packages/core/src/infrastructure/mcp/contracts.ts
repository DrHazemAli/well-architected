export interface McpTool {
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
}

export interface McpContent {
  type: "text";
  text: string;
}

export interface McpToolResult {
  content: McpContent[];
  structuredContent?: unknown;
  isError: boolean;
}

export interface McpServerDescriptor {
  name: string;
  version: string;
  instructions: string;
  protocolVersion?: string;
}

export interface McpToolset {
  listTools(): McpTool[];
  callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolResult>;
}

/** Thrown by a toolset when the request itself is invalid (JSON-RPC -32602). */
export class McpInvalidParamsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpInvalidParamsError";
  }
}

export function textResult(value: unknown, isError = false): McpToolResult {
  return {
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
    ...(isError ? {} : { structuredContent: value }),
    isError,
  };
}

export function errorResult(message: string): McpToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

export const TOOL_HOST_READY_FILE_ENV = "WA_TOOL_HOST_READY_FILE";
