import { InputError, InterruptedError } from "@well-architected/core";
import type { PromptPort } from "./prompt.js";
import type { CreateRequest, DetectionResult } from "@well-architected/core";

export interface PromptRunInput {
  request: CreateRequest;
  detection: DetectionResult;
  agentsExists: boolean;
  cwd: string;
  prompt: PromptPort;
  signal: AbortSignal;
  diagnose: (message: string) => void;
}

export async function askPrompt(input: PromptRunInput, question: string): Promise<string> {
  const answer = await input.prompt.ask(question);
  if (answer !== null) return answer;
  if (input.signal.aborted) throw new InterruptedError();
  throw new InputError(
    "create-cancelled",
    "Cancelled; no files were written.",
    "Run non-interactively with --yes or --json.",
  );
}
