import type { Environment, Scheduler } from "@well-architected/core";
import type { FileStore } from "@well-architected/core";
import type { InputReader } from "./input.js";
import type { OutputWriter } from "./output.js";
import type { FlagSpec, ParsedOptions } from "./options.js";
import type { PromptPort } from "./prompt.js";
import type { ModelSelection } from "@well-architected/core";
import type { ConfigService } from "@well-architected/core";
import type { ModelConfigService } from "@well-architected/core";
import type { ModelOverrides } from "@well-architected/core";

export interface CommandExecution {
  cwd: string;
  env: Environment;
  files: FileStore;
  input: InputReader;
  output: OutputWriter;
  signal: AbortSignal;
  scheduler: Scheduler;
  version: string;
  prompt?: PromptPort;
  config: ConfigService;
  modelConfig: ModelConfigService;
}

export interface Command {
  readonly path: readonly string[];
  readonly summary: string;
  readonly usage: string;
  readonly flags: readonly FlagSpec[];
  run(argv: readonly string[], execution: CommandExecution): Promise<number>;
}

export const JSON_FLAG: FlagSpec = {
  name: "json",
  type: "boolean",
  description: "Write a versioned JSON report to stdout",
};

export const PROVIDER_FLAGS: readonly FlagSpec[] = [
  {
    name: "provider",
    type: "string",
    description: "Model provider: openai, openrouter, azure, vercel, anthropic, openai-compatible, codex, claude, agent",
    valueName: "name",
  },
  { name: "model", type: "string", description: "Model or deployment name", valueName: "id" },
  { name: "api-base", type: "string", description: "Override the provider endpoint", valueName: "url" },
  { name: "key-env", type: "string", description: "Environment variable that holds the API key", valueName: "name" },
];

export function providerOverrides(
  options: ParsedOptions,
  flagName = "provider",
): ModelOverrides | undefined {
  const provider = options.string(flagName);
  const model = options.string("model");
  const apiBase = options.string("api-base");
  const keyEnv = options.string("key-env");
  if (provider === undefined && model === undefined && apiBase === undefined && keyEnv === undefined) {
    return undefined;
  }
  return {
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
    ...(apiBase === undefined ? {} : { apiBase }),
    ...(keyEnv === undefined ? {} : { keyEnv }),
  };
}

export async function resolveProviderSelection(
  options: ParsedOptions,
  execution: CommandExecution,
  flagName = "provider",
  projectRoot = execution.cwd,
): Promise<ModelSelection | undefined> {
  return execution.modelConfig.resolve(providerOverrides(options, flagName), execution.env, projectRoot);
}
