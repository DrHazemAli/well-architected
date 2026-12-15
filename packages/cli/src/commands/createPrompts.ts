import { InputError, InterruptedError } from "../core/errors.js";
import type { PromptPort } from "../core/prompt.js";
import type { CreateRequest } from "../domain/create/types.js";
import type { PromptRunInput } from "./createPromptCore.js";
import {
  askAgents,
  askArchitecture,
  askCompliance,
  askDescription,
  askFit,
  askFramework,
  askHooks,
  askLanguage,
  askName,
  askTeam,
} from "./createPromptFields.js";

export type { PromptRunInput } from "./createPromptCore.js";

export async function runCreatePrompts(input: PromptRunInput): Promise<CreateRequest> {
  const request: CreateRequest = {
    ...input.request,
    fit: { ...input.request.fit },
    ...(input.request.hooks === undefined ? {} : { hooks: [...input.request.hooks] }),
  };
  const name = await askName(input, request);
  request.name = name;
  const description = (await askDescription(input, request, name)).trim();
  if (description !== "") request.description = description;
  const teamSize = await askTeam(input, request);
  request.teamSize = teamSize;
  const language = await askLanguage(input, request);
  request.language = language;
  const framework = await askFramework(input, request, language);
  request.framework = framework.value;
  if (framework.selected) request.frameworkSourceHint = "selected";
  if (request.architecture === undefined || request.architecture === "auto") {
    await askFit(input, request);
    await askArchitecture(input, request, teamSize);
  }
  request.compliance = await askCompliance(input, request);
  await askHooks(input, request);
  await askAgents(input, request);
  return request;
}

export async function confirmCreate(prompt: PromptPort, signal: AbortSignal, summary: string): Promise<void> {
  const answer = await prompt.ask(`${summary} Write files? [y/N] `);
  if (answer === null) {
    if (signal.aborted) throw new InterruptedError();
    throw new InputError("create-cancelled", "Cancelled; no files were written.");
  }
  const normalized = answer.trim().toLowerCase();
  if (!["y", "yes"].includes(normalized)) {
    throw new InputError("create-cancelled", "Cancelled; no files were written.");
  }
}
