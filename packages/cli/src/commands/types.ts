import type { Environment } from "../core/environment.js";
import type { FileStore } from "../core/files.js";
import type { InputReader } from "../infrastructure/process/NodeInputReader.js";
import type { OutputWriter } from "../core/output.js";
import type { FlagSpec, ParsedOptions } from "../core/options.js";
import type { PromptPort } from "../core/prompt.js";
import type { ModelSelection } from "../domain/model.js";

export interface CommandExecution {
  cwd: string;
  env: Environment;
  files: FileStore;
  input: InputReader;
  output: OutputWriter;
  signal: AbortSignal;
  version: string;
  prompt?: PromptPort;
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

export function providerSelection(
  options: ParsedOptions,
  env: Environment,
  flagName = "provider",
): ModelSelection | undefined {
  const provider = options.string(flagName) ?? env.get("WA_MODEL_PROVIDER");
  if (provider === undefined || provider.trim() === "") return undefined;
  const model = options.string("model") ?? env.get("WA_MODEL");
  const apiBase = options.string("api-base");
  const keyEnv = options.string("key-env");
  return {
    provider,
    ...(model === undefined ? {} : { model }),
    ...(apiBase === undefined ? {} : { apiBase }),
    ...(keyEnv === undefined ? {} : { keyEnv }),
  };
}
