import type { ProcessResult } from "../../../platform/process.js";

export type CodingAgent = "codex" | "claude";

export interface CodingAgentRunRequest {
  agent: CodingAgent;
  repo: string;
  task: string;
  write: boolean;
  signal?: AbortSignal;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface CodingAgentRunner {
  run(request: CodingAgentRunRequest): Promise<ProcessResult>;
}
