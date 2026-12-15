import { basename, resolve } from "node:path";

import { recommendArchitecture } from "../domain/create/architecture.js";
import { ALL_HOOKS, LANGUAGE_CATALOG } from "../domain/create/catalog.js";
import {
  frameworksFor,
  isFrameworkFor,
  parseArchitecture,
} from "../domain/create/catalogLookup.js";
import { parseHookList } from "../domain/create/config.js";
import {
  LANGUAGE_CHOICES,
  parseAgentsChoice,
  parseComplianceChoice,
  parseHooksChoice,
  parseLanguageChoice,
  parseTeamSize,
  validateProjectName,
  yesNo,
} from "../domain/create/questions.js";
import {
  ARCHITECTURES,
  type AgentsMode,
  type Compliance,
  type CreateRequest,
  type DetectionResult,
  type Language,
} from "../domain/create/types.js";
import { askPrompt, type PromptRunInput } from "./createPromptCore.js";

function defaultName(request: CreateRequest, detection: DetectionResult, cwd: string): string {
  const target = request.dir === undefined ? cwd : resolve(cwd, request.dir);
  return (request.name ?? detection.name ?? basename(target)).trim();
}

export async function askName(input: PromptRunInput, request: CreateRequest): Promise<string> {
  const fallback = defaultName(request, input.detection, input.cwd);
  for (;;) {
    const answer = await askPrompt(input, `Project name [${fallback}]: `);
    const value = answer.trim() === "" ? fallback : answer.trim();
    const problem = validateProjectName(value);
    if (problem === null) return value;
    input.diagnose(problem);
  }
}

export async function askDescription(input: PromptRunInput, request: CreateRequest, name: string): Promise<string> {
  const fallback = request.description ?? `${name} project`;
  return askPrompt(input, `Description [${fallback}]: `);
}

export async function askTeam(input: PromptRunInput, request: CreateRequest): Promise<number> {
  const fallback = request.teamSize ?? 2;
  for (;;) {
    const answer = await askPrompt(input, `Team size [${fallback}]: `);
    const parsed = answer.trim() === "" ? fallback : parseTeamSize(answer);
    if (parsed !== null) return parsed;
    input.diagnose("Enter a whole number of at least 1.");
  }
}

export async function askLanguage(input: PromptRunInput, request: CreateRequest): Promise<Language> {
  const fallback = request.language ?? input.detection.language ?? "typescript";
  for (;;) {
    const answer = await askPrompt(input, `Language [${fallback}] (${LANGUAGE_CHOICES.join(", ")}): `);
    const value = parseLanguageChoice(answer, fallback);
    if ((LANGUAGE_CHOICES as readonly string[]).includes(value)) return value as Language;
    input.diagnose(`Choose one of: ${LANGUAGE_CHOICES.join(", ")}.`);
  }
}

export async function askFramework(
  input: PromptRunInput,
  request: CreateRequest,
  language: Language,
): Promise<{ value: string; selected: boolean }> {
  const detected = input.detection.language === language ? input.detection.framework : undefined;
  const requested = request.framework !== undefined && isFrameworkFor(language, request.framework)
    ? request.framework
    : undefined;
  const fallback = requested ?? (detected !== undefined && isFrameworkFor(language, detected)
    ? detected
    : LANGUAGE_CATALOG[language].defaultFramework);
  for (;;) {
    const answer = await askPrompt(input, `Framework [${fallback}] (${frameworksFor(language).join(", ")}): `);
    const typed = answer.trim();
    const value = typed === "" ? fallback : typed;
    if (isFrameworkFor(language, value)) return { value, selected: typed !== "" };
    input.diagnose(`Choose one of: ${frameworksFor(language).join(", ")}.`);
  }
}

export async function askFit(input: PromptRunInput, request: CreateRequest): Promise<void> {
  const questions: ReadonlyArray<readonly [keyof CreateRequest["fit"], string]> = [
    ["services", "Independent scaling, release or data ownership? (y/N) "],
    ["events", "Event-driven core? (y/N) "],
    ["isolation", "Regulatory or blast-radius isolation? (y/N) "],
    ["ops", "Operational maturity for tracing, contract tests and on-call? (y/N) "],
  ];
  for (const [key, question] of questions) {
    const fallback = request.fit[key];
    for (;;) {
      const parsed = yesNo(await askPrompt(input, question), fallback);
      if (parsed !== null) {
        request.fit = { ...request.fit, [key]: parsed };
        break;
      }
      input.diagnose("Answer y or n.");
    }
  }
}

export async function askArchitecture(input: PromptRunInput, request: CreateRequest, teamSize: number): Promise<void> {
  const recommended = recommendArchitecture(teamSize, request.fit);
  const options: readonly string[] = ARCHITECTURES;
  for (;;) {
    const answer = await askPrompt(input, `Architecture [${recommended.architecture}] (${options.join("|")}|auto): `);
    const typed = answer.trim();
    if (typed === "" || typed === "auto") {
      request.architecture = "auto";
      return;
    }
    const parsed = parseArchitecture(typed);
    if (parsed !== undefined) {
      request.architecture = parsed;
      return;
    }
    input.diagnose(`Choose one of: ${options.join(", ")}, auto.`);
  }
}

export async function askCompliance(input: PromptRunInput, request: CreateRequest): Promise<Compliance> {
  const fallback: Compliance = request.compliance ?? "none";
  for (;;) {
    const parsed = parseComplianceChoice(await askPrompt(input, `Compliance [${fallback}] (none|regulated): `), fallback);
    if (parsed !== null) return parsed;
    input.diagnose("Choose none or regulated.");
  }
}

export async function askHooks(input: PromptRunInput, request: CreateRequest): Promise<void> {
  const fallback = request.hooks ?? [...ALL_HOOKS];
  for (;;) {
    const raw = await askPrompt(input, `Hooks [${fallback.join(",")}] (comma-separated or none): `);
    const parsed = parseHooksChoice(raw, fallback, parseHookList);
    if (parsed !== null) {
      request.hooks = parsed;
      return;
    }
    input.diagnose("Use secret, risky, format, leak, gate or none.");
  }
}

export async function askAgents(input: PromptRunInput, request: CreateRequest): Promise<void> {
  const fallback: AgentsMode = request.agentsMd ?? (input.agentsExists ? "append" : "create");
  for (;;) {
    const parsed = parseAgentsChoice(await askPrompt(input, `AGENTS.md [${fallback}] (create|append|none): `), fallback);
    if (parsed !== null) {
      request.agentsMd = parsed;
      return;
    }
    input.diagnose("Choose create, append or none.");
  }
}
