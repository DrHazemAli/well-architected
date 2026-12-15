import { InputError, InterruptedError } from "../core/errors.js";
import type { PromptPort } from "../core/prompt.js";
import type { CreateRequest, DetectionResult } from "../domain/create/types.js";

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
