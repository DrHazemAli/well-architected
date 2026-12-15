import { resolve } from "node:path";

import { InputError } from "../core/errors.js";
import { parseOptions, type FlagSpec, type ParsedOptions } from "../core/options.js";
import { parseArchitecture, parseLanguage } from "../domain/create/catalogLookup.js";
import { mergeRequest, parseCreateConfig, parseHookList } from "../domain/create/config.js";
import type { AgentsMode, ArchitectureChoice, Compliance, CreateRequest, FitAnswers, HookName, Language } from "../domain/create/types.js";
import { ARCHITECTURES, LANGUAGES } from "../domain/create/types.js";
import type { CommandExecution } from "./types.js";
import { JSON_FLAG } from "./types.js";

const ARCHITECTURE_CHOICES: readonly string[] = [...ARCHITECTURES, "auto"];

function booleanFit(options: ParsedOptions): FitAnswers {
  return {
    services: options.boolean("services"),
    events: options.boolean("events"),
    isolation: options.boolean("isolation"),
    ops: options.boolean("ops"),
  };
}

function fitSpecified(options: ParsedOptions): FitAnswers {
  return {
    services: options.has("services"),
    events: options.has("events"),
    isolation: options.has("isolation"),
    ops: options.has("ops"),
  };
}

function hooksFrom(options: ParsedOptions): HookName[] | undefined {
  if (!options.has("hooks")) return undefined;
  return parseHookList(options.list("hooks"));
}

function frameworkFrom(options: ParsedOptions): { framework: string | undefined; hint: "flag" | undefined } {
  const raw = options.string("framework");
  const framework = raw?.trim();
  return { framework: framework === "" ? undefined : framework, hint: framework === undefined || framework === "" ? undefined : "flag" };
}

export function parseCreateRequest(argv: readonly string[]): CreateRequest {
  const flags = flagSpecs();
  const options = parseOptions(argv, { flags, allowPositionals: true, maxPositionals: 1 });
  const name = options.positionals[0]?.trim();
  const languageRaw = options.string("language");
  const language: Language | undefined = languageRaw === undefined ? undefined : parseLanguage(languageRaw);
  const architectureRaw = options.string("architecture");
  const architecture: ArchitectureChoice | undefined = architectureRaw === undefined
    ? undefined
    : parseArchitecture(architectureRaw);
  const framework = frameworkFrom(options);
  return {
    name: name === "" ? undefined : name,
    dir: options.string("dir"),
    description: options.string("description"),
    teamSize: options.number("team-size"),
    language,
    framework: framework.framework,
    frameworkSourceHint: framework.hint,
    architecture,
    compliance: options.string("compliance") as Compliance | undefined,
    hooks: hooksFrom(options),
    agentsMd: options.string("agents-md") as AgentsMode | undefined,
    fit: booleanFit(options),
    fitSpecified: fitSpecified(options),
    force: options.boolean("force"),
    yes: options.boolean("yes"),
    json: options.boolean("json"),
    configFile: options.string("config"),
  };
}

export async function applyConfigFile(execution: CommandExecution, request: CreateRequest): Promise<CreateRequest> {
  const file = request.configFile;
  if (file === undefined) return request;
  const path = resolve(execution.cwd, file);
  if (!(await execution.files.isFile(path))) {
    throw new InputError("config-missing", `Create config not found: ${file}`);
  }
  const parsed = parseCreateConfig(await execution.files.readText(path));
  return mergeRequest(request, parsed);
}

export function flagSpecs(): readonly FlagSpec[] {
  return [
    JSON_FLAG,
    { name: "description", type: "string", description: "Project description", valueName: "text" },
    { name: "team-size", type: "number", description: "Team size for architecture fit", valueName: "N" },
    { name: "language", type: "string", choices: LANGUAGES, description: "Project language", valueName: "name" },
    { name: "framework", type: "string", description: "Framework for the language", valueName: "name" },
    { name: "architecture", type: "string", choices: ARCHITECTURE_CHOICES, description: "Architecture or auto", valueName: "name" },
    { name: "compliance", type: "string", choices: ["none", "regulated"], description: "Compliance regime", valueName: "name" },
    { name: "hooks", type: "list", description: "Hooks: secret, risky, format, leak, gate or none; repeatable/comma-separated", valueName: "list" },
    { name: "agents-md", type: "string", choices: ["create", "append", "none"], description: "AGENTS.md mode", valueName: "mode" },
    { name: "dir", type: "string", description: "Target directory", valueName: "path" },
    { name: "force", type: "boolean", description: "Overwrite planned files that already exist" },
    { name: "yes", type: "boolean", description: "Use defaults and skip prompts/confirmation" },
    { name: "services", type: "boolean", description: "Fit: independent scaling, release or data ownership" },
    { name: "events", type: "boolean", description: "Fit: event-driven core" },
    { name: "isolation", type: "boolean", description: "Fit: regulatory or blast-radius isolation" },
    { name: "ops", type: "boolean", description: "Fit: tracing, contract tests and on-call maturity" },
    { name: "config", type: "string", description: "Read defaults from a JSON/YAML config file", valueName: "file" },
  ];
}
