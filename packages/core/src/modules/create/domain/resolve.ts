import { basenamePath, resolvePath } from "../../../kernel/paths.js";

import { InputError } from "../../../kernel/errors.js";
import { recommendArchitecture, EXPLICIT_ARCHITECTURE_REASON } from "./architecture.js";
import { ALL_HOOKS, LANGUAGE_CATALOG } from "./catalog.js";
import { isFrameworkFor, languageForFramework } from "./catalogLookup.js";
import { MAX_TEAM_SIZE, validateProjectName } from "./questions.js";
import type {
  AgentsMode,
  ArchitectureName,
  Compliance,
  CreateAnswers,
  CreateRequest,
  DetectionResult,
  FrameworkSource,
  HookName,
  Language,
} from "./types.js";

function fail(code: string, message: string, hint?: string): never {
  throw new InputError(code, message, hint);
}

function resolveTarget(request: CreateRequest, detection: DetectionResult, cwd: string): { targetDir: string; name: string } {
  const pathInput = request.dir ?? request.name;
  const targetDir = pathInput === undefined ? cwd : resolvePath(cwd, pathInput);
  const fallbackName = request.dir === undefined && request.name !== undefined
    ? request.name
    : detection.name ?? basenamePath(targetDir);
  const name = (request.name ?? fallbackName).trim();
  const problem = validateProjectName(name);
  if (problem !== null) fail("invalid-name", `Invalid project name "${name}": ${problem}`);
  return { targetDir, name };
}

function resolveLanguageAndFramework(
  request: CreateRequest,
  detection: DetectionResult,
): { language: Language; framework: string; source: FrameworkSource } {
  const explicitLanguage = request.language;
  const explicitFramework = request.framework;
  if (explicitFramework !== undefined) {
    const inferred = languageForFramework(explicitFramework);
    if (inferred === undefined) {
      fail("invalid-framework", `Unknown framework "${explicitFramework}"`, "See docs/cli/create.md for supported frameworks.");
    }
    const language = explicitLanguage ?? inferred;
    if (!isFrameworkFor(language, explicitFramework)) {
      fail("invalid-framework", `Framework "${explicitFramework}" is not supported for ${language}`, `Supported: ${LANGUAGE_CATALOG[language].frameworks.map((entry) => entry.name).join(", ")}`);
    }
    return { language, framework: explicitFramework, source: request.frameworkSourceHint ?? "flag" };
  }
  const language = explicitLanguage ?? detection.language ?? "typescript";
  if (detection.detected && detection.language === language && detection.framework !== undefined
    && isFrameworkFor(language, detection.framework)) {
    return { language, framework: detection.framework, source: "detected" };
  }
  const descriptor = LANGUAGE_CATALOG[language];
  return { language, framework: descriptor.defaultFramework, source: "default" };
}

export function validateTeamSize(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > MAX_TEAM_SIZE) {
    fail("invalid-team-size", `team_size must be an integer between 1 and ${MAX_TEAM_SIZE}`);
  }
  return value;
}

export function resolveAnswers(
  request: CreateRequest,
  detection: DetectionResult,
  cwd: string,
  agentsExists: boolean,
): CreateAnswers {
  const { targetDir, name } = resolveTarget(request, detection, cwd);
  const { language, framework, source } = resolveLanguageAndFramework(request, detection);
  const teamSize = validateTeamSize(request.teamSize ?? 2);
  const description = (request.description ?? `${name} project`).trim();
  if (description === "") fail("invalid-description", "description must not be empty");
  const compliance: Compliance = request.compliance ?? "none";
  const hooks: HookName[] = request.hooks === undefined ? [...ALL_HOOKS] : request.hooks;
  const agentsMd: AgentsMode = request.agentsMd ?? (agentsExists ? "append" : "create");
  let architecture: ArchitectureName;
  let architectureReason: string;
  if (request.architecture !== undefined && request.architecture !== "auto") {
    architecture = request.architecture;
    architectureReason = EXPLICIT_ARCHITECTURE_REASON;
  } else {
    const recommended = recommendArchitecture(teamSize, request.fit);
    architecture = recommended.architecture;
    architectureReason = recommended.reason;
  }
  return {
    name,
    targetDir,
    description,
    teamSize,
    language,
    framework,
    frameworkSource: source,
    detected: detection.detected,
    detectionEvidence: detection.evidence,
    architecture,
    architectureReason,
    compliance,
    hooks,
    agentsMd,
    fit: request.fit,
    force: request.force,
  };
}
