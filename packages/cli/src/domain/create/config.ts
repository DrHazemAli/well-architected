import { parse as parseYaml } from "yaml";

import { InputError, UsageError } from "../../core/errors.js";
import { isHookName, languageForFramework, parseArchitecture, parseLanguage } from "./catalogLookup.js";
import type { AgentsMode, ArchitectureChoice, Compliance, CreateRequest, FitAnswers, HookName, Language } from "./types.js";

export interface CreateConfig {
  name: string | undefined;
  dir: string | undefined;
  description: string | undefined;
  teamSize: number | undefined;
  language: Language | undefined;
  framework: string | undefined;
  architecture: ArchitectureChoice | undefined;
  compliance: Compliance | undefined;
  hooks: HookName[] | undefined;
  agentsMd: AgentsMode | undefined;
  fit: FitAnswers;
}

const ALLOWED = new Set([
  "name", "dir", "description", "team_size", "language", "framework",
  "architecture", "compliance", "hooks", "agents_md", "services", "events", "isolation", "ops",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new InputError("invalid-create-config", message, "See docs/cli/create.md for the config schema.");
}

export function parseHookList(raw: readonly string[]): HookName[] {
  const names: string[] = [];
  for (const item of raw) {
    for (const part of item.split(",")) {
      const trimmed = part.trim();
      if (trimmed !== "") names.push(trimmed);
    }
  }
  if (names.length === 0) throw new UsageError("--hooks expects at least one hook name");
  if (names.includes("none")) {
    if (names.length > 1) throw new UsageError('--hooks "none" cannot be combined with other hooks');
    return [];
  }
  const result: HookName[] = [];
  for (const name of names) {
    if (!isHookName(name)) {
      throw new UsageError(`Unknown hook "${name}"; expected secret, risky, format, leak, gate or none`);
    }
    if (!result.includes(name)) result.push(name);
  }
  return result;
}

function optionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") fail(`${key} must be a non-empty string`);
  return value.trim();
}

function parseConfigHooks(raw: unknown): HookName[] | undefined {
  if (raw === undefined) return undefined;
  const rawHooks = typeof raw === "string" ? [raw] : raw;
  if (!Array.isArray(rawHooks) || !rawHooks.every((item) => typeof item === "string")) {
    fail("hooks must be a list of hook names");
  }
  try {
    return parseHookList(rawHooks as string[]);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

function parseConfigBool(raw: Record<string, unknown>, key: string): boolean {
  const value = raw[key];
  if (value === undefined) return false;
  if (typeof value !== "boolean") fail(`${key} must be true or false`);
  return value;
}

function parseConfigMapping(text: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    fail(`config is not valid JSON/YAML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(raw)) fail("config must be a mapping");
  const unknown = Object.keys(raw).filter((key) => !ALLOWED.has(key));
  if (unknown.length > 0) fail(`unknown config key${unknown.length === 1 ? "" : "s"} ${unknown.sort().join(", ")}`);
  return raw;
}

function parseConfigSelections(raw: Record<string, unknown>): Pick<CreateConfig, "language" | "framework" | "architecture" | "compliance" | "hooks" | "agentsMd"> {
  const languageRaw = optionalString(raw, "language");
  const language = languageRaw === undefined ? undefined : parseLanguage(languageRaw);
  if (languageRaw !== undefined && language === undefined) fail(`unknown language "${languageRaw}"`);
  const architectureRaw = optionalString(raw, "architecture");
  const architecture = architectureRaw === undefined ? undefined : parseArchitecture(architectureRaw);
  if (architectureRaw !== undefined && architecture === undefined) fail(`unknown architecture "${architectureRaw}"`);
  const complianceRaw = optionalString(raw, "compliance");
  if (complianceRaw !== undefined && complianceRaw !== "none" && complianceRaw !== "regulated") fail("compliance must be none or regulated");
  const agentsRaw = optionalString(raw, "agents_md");
  if (agentsRaw !== undefined && agentsRaw !== "create" && agentsRaw !== "append" && agentsRaw !== "none") {
    fail("agents_md must be create, append or none");
  }
  const framework = optionalString(raw, "framework");
  if (framework !== undefined && language === undefined && languageForFramework(framework) === undefined) {
    fail(`unknown framework "${framework}"`);
  }
  return {
    language,
    framework,
    architecture,
    compliance: complianceRaw as Compliance | undefined,
    hooks: parseConfigHooks(raw.hooks),
    agentsMd: agentsRaw as AgentsMode | undefined,
  };
}

export function parseCreateConfig(text: string): CreateConfig {
  const raw = parseConfigMapping(text);
  const teamSize = raw.team_size;
  if (teamSize !== undefined && (typeof teamSize !== "number" || !Number.isInteger(teamSize) || teamSize < 1)) {
    fail("team_size must be a positive integer");
  }
  return {
    ...parseConfigSelections(raw),
    name: optionalString(raw, "name"),
    dir: optionalString(raw, "dir"),
    description: optionalString(raw, "description"),
    teamSize,
    fit: {
      services: parseConfigBool(raw, "services"),
      events: parseConfigBool(raw, "events"),
      isolation: parseConfigBool(raw, "isolation"),
      ops: parseConfigBool(raw, "ops"),
    },
  };
}

export function mergeRequest(flags: CreateRequest, config: CreateConfig): CreateRequest {
  const pick = <T>(flag: T | undefined, fromConfig: T | undefined): T | undefined => flag ?? fromConfig;
  return {
    name: pick(flags.name, config.name),
    dir: pick(flags.dir, config.dir),
    description: pick(flags.description, config.description),
    teamSize: pick(flags.teamSize, config.teamSize),
    language: pick(flags.language, config.language),
    framework: pick(flags.framework, config.framework),
    frameworkSourceHint: flags.frameworkSourceHint
      ?? (flags.framework === undefined && config.framework !== undefined ? "flag" : undefined),
    architecture: pick(flags.architecture, config.architecture),
    compliance: pick(flags.compliance, config.compliance),
    hooks: pick(flags.hooks, config.hooks),
    agentsMd: pick(flags.agentsMd, config.agentsMd),
    fit: {
      services: flags.fitSpecified.services ? flags.fit.services : config.fit.services,
      events: flags.fitSpecified.events ? flags.fit.events : config.fit.events,
      isolation: flags.fitSpecified.isolation ? flags.fit.isolation : config.fit.isolation,
      ops: flags.fitSpecified.ops ? flags.fit.ops : config.fit.ops,
    },
    fitSpecified: { ...flags.fitSpecified },
    force: flags.force,
    yes: flags.yes,
    json: flags.json,
    configFile: flags.configFile,
  };
}

export function emptyConfig(): CreateConfig {
  return {
    name: undefined, dir: undefined, description: undefined, teamSize: undefined,
    language: undefined, framework: undefined, architecture: undefined, compliance: undefined,
    hooks: undefined, agentsMd: undefined,
    fit: { services: false, events: false, isolation: false, ops: false },
  };
}
