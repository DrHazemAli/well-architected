import { fileURLToPath } from "node:url";

export interface ToolHostCommandSpec {
  moduleUrl: string;
  exportName?: string;
  args?: readonly string[];
  name?: string;
  version?: string;
  instructions?: string;
}

export interface AgentToolHostCommand {
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>>;
}

export function toolHostCommand(spec: ToolHostCommandSpec): AgentToolHostCommand {
  const entry = fileURLToPath(new URL("./ToolHostEntry.js", import.meta.url));
  const env: Record<string, string> = {};
  if (spec.name !== undefined) env.WA_TOOL_HOST_NAME = spec.name;
  if (spec.version !== undefined) env.WA_TOOL_HOST_VERSION = spec.version;
  if (spec.instructions !== undefined) env.WA_TOOL_HOST_INSTRUCTIONS = spec.instructions;
  return {
    command: process.execPath,
    args: [entry, spec.moduleUrl, spec.exportName ?? "createToolset", ...(spec.args ?? [])],
    ...(Object.keys(env).length === 0 ? {} : { env }),
  };
}
